// Creates and signs one invoice, tries to pay an altered copy, then pays the real one.
// The altered copy is sent to the network for real, to prove the contract rejects it.
import { readFileSync } from "node:fs";
import { Address, Keypair, Operation, contract, nativeToScVal } from "@stellar/stellar-sdk";
import {
  buildMessage, checkInvoice, hashDetails, invoiceAddress, keysFromSeed, networkId, newInvoiceId, newSalt,
  signInvoice, toStruct,
} from "@invoice-vault/signing";
import { RPC_URL, hexFile, networkPassphrase, path, send, server, simulate, submit } from "./lib/testnet.mjs";

const { vault, token } = JSON.parse(readFileSync(path("deployments/testnet.json"), "utf8"));
const keys = keysFromSeed(hexFile("INVOICE_SEED_FILE", 32));
const network = networkId(networkPassphrase);
const fail = (message) => { throw new Error(message); };

// Merchant: create and sign.
const invoice = {
  id: newInvoiceId(),
  token,
  amount: 50_0000000n, // 50 XLM
  expires_at: BigInt(Math.floor(Date.now() / 1000) + 3600),
  details_hash: hashDetails("Test invoice", newSalt()),
};
const signature = signInvoice(buildMessage(network, vault, invoice), keys.secretKey);
const to = invoiceAddress(vault, invoice.id);
console.log(`Invoice ${invoice.id}\nAddress ${to}`);

// Payer: a new account with free test XLM.
const payer = Keypair.random();
await server.fundAddress(payer.publicKey());

const args = (fields) => [
  new Address(payer.publicKey()).toScVal(),
  new Address(to).toScVal(),
  toStruct(fields),
  nativeToScVal(invoice.amount, { type: "i128" }), // the payment, in full
  nativeToScVal(Buffer.from(signature)),
];
const pay = (fields) => (auth) =>
  Operation.invokeContractFunction({ contract: vault, function: "pay_invoice", args: args(fields), auth });

const client = await contract.Client.from({
  rpcUrl: RPC_URL, networkPassphrase, publicKey: payer.publicKey(), contractId: vault,
});
const paid = async () => (await client.paid({ id: invoice.id })).result;

// Someone changes the amount on a copy.
const altered = { ...invoice, amount: 500_0000000n };
if (checkInvoice(signature, buildMessage(network, vault, altered), keys.publicKey)) fail("Altered copy passed our check");
console.log("Altered copy: our own check says do not pay");

// Force it through anyway. A simulation of it would fail and stop us, so borrow the
// resources and approval of the real invoice. Only the signature check can refuse it.
const real = await simulate(payer, pay(invoice));
const [approval] = real.auth;
approval.rootInvocation.function.contractFn.args = args(altered);
const rejected = await submit("Altered copy", payer, pay(altered)([approval]), real);
if (rejected.status !== "FAILED") fail(`Altered copy: ${rejected.status} ${rejected.hash}`);
const reason = JSON.stringify(rejected.diagnosticEventsXdr ?? [], (_, v) => (typeof v === "bigint" ? `${v}` : v));
if (!/failed verification.*ML_DSA_65/.test(reason)) fail(`Altered copy failed for another reason: ${rejected.hash} ${reason}`);
if ((await paid()) !== 0n) fail("Altered copy was recorded as paid");
console.log(`Altered copy: rejected onchain by the signature check, tx ${rejected.hash}`);

// Pay the real one.
const { hash } = await send("Real invoice", payer, pay(invoice));
if ((await paid()) !== invoice.amount) fail("Payment not recorded");
console.log(`Real invoice: paid in full, tx ${hash}`);
