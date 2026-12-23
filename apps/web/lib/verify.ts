// Decides whether an invoice is safe to pay. Runs in the payer's browser and trusts
// only the blockchain, so it still works if our own server is lying.
import { Account, Contract, TransactionBuilder, nativeToScVal, rpc, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { buildMessage, checkInvoice, fingerprint, invoiceAddress, networkId } from "@invoice-vault/signing";
import { KNOWN_CODE, PASSPHRASE, RPC_URL, XLM } from "./config";
import { fromBase64, parseDetails, parseDocument, toFields, toHex, type Details, type InvoiceDocument } from "./document";

export const server = new rpc.Server(RPC_URL);

export type Verdict =
  | { state: "do-not-pay"; reason: string }
  | { state: "unreachable" }
  | {
      state: "verified" | "paid" | "expired" | "void";
      invoice: InvoiceDocument; details: Details; address: string; fingerprint: string;
      amount: bigint; paid: bigint; expiresAt: bigint;
    };

export const NOBODY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export async function read(contract: string, name: string, ...args: xdr.ScVal[]): Promise<unknown> {
  const tx = new TransactionBuilder(new Account(NOBODY, "0"), { fee: "100", networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contract).call(name, ...args))
    .setTimeout(60)
    .build();
  const result = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(result) || !result.result) throw new Error(`Couldn't read ${name}`);
  return scValToNative(result.result.retval);
}

const isMissing = (error: unknown) => (error as { code?: number })?.code === 404;

export async function codeHash(vault: string): Promise<string | null> {
  try {
    const { executable } = await server.getContractInstance(vault);
    // Token contracts are built into the network and have no code hash.
    return executable.type === "contractExecutableWasm" ? toHex(executable.wasmHash.toBytes()) : null;
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

async function isVoid(vault: string, id: bigint) {
  try {
    await server.getContractData(vault, nativeToScVal(["Voided", id], { type: ["symbol", "u64"] }), rpc.Durability.Persistent);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

export async function verify(input: unknown): Promise<Verdict> {
  const stop = (reason: string): Verdict => ({ state: "do-not-pay", reason });

  let invoice: InvoiceDocument, fields, message;
  try {
    invoice = parseDocument(input);
    fields = toFields(invoice);
    message = buildMessage(networkId(PASSPHRASE), invoice.vault, fields);
  } catch {
    return stop("This isn't a complete invoice. Part of it is missing or damaged.");
  }

  try {
    // Another contract could claim any key and take the money differently.
    const code = await codeHash(invoice.vault);
    if (code === null || !KNOWN_CODE.includes(code)) {
      return stop("The payment address on this invoice isn't an invoice vault.");
    }
    const key = Uint8Array.from((await read(invoice.vault, "invoice_key")) as Uint8Array);
    if (!checkInvoice(fromBase64(invoice.signature), message, key)) {
      return stop("This invoice was changed after the merchant signed it, or the merchant never signed it.");
    }
    if (invoice.token !== XLM) return stop("This invoice asks for a token this page doesn't support.");

    let details: Details;
    try {
      details = parseDetails(invoice.details);
    } catch {
      return stop("The details on this invoice can't be read.");
    }

    const [paid, voided] = await Promise.all([
      read(invoice.vault, "paid", nativeToScVal(fields.id, { type: "u64" })) as Promise<bigint>,
      isVoid(invoice.vault, fields.id),
    ]);
    const now = BigInt(Math.floor(Date.now() / 1000));
    const state =
      paid >= fields.amount ? "paid" : voided ? "void" : now > fields.expires_at ? "expired" : "verified";
    return {
      state, invoice, details, address: invoiceAddress(invoice.vault, fields.id), fingerprint: fingerprint(key),
      amount: fields.amount, paid, expiresAt: fields.expires_at,
    };
  } catch (error) {
    console.error(error);
    return { state: "unreachable" };
  }
}
