// Always goes through pay_invoice. A plain transfer to the W address would skip the
// contract's signature check.
import { Address, BASE_FEE, Contract, TransactionBuilder, nativeToScVal, rpc, type Transaction } from "@stellar/stellar-sdk";
import { invoiceAddress, toStruct } from "@invoice-vault/signing";
import { PASSPHRASE } from "./config";
import { fromBase64, toFields, type InvoiceDocument } from "./document";
import { server } from "./verify";

const CONTRACT_ERRORS: Record<string, string> = {
  1: "That amount can't be paid.",
  2: "This invoice has expired.",
  3: "The payment address doesn't match this invoice.",
  4: "The merchant has cancelled this invoice.",
  5: "That's more than is left to pay.",
  6: "This vault doesn't accept that token.",
};

function explain(error: string): string {
  if (/Error\(Crypto/.test(error)) return "The contract rejected the merchant's signature. Do not pay this invoice.";
  if (/Error\(Contract, #10\)|balance/i.test(error)) return "Your wallet doesn't have enough XLM for this payment.";
  const code = /Error\(Contract, #(\d+)\)/.exec(error)?.[1];
  return (code && CONTRACT_ERRORS[code]) ?? "The network refused this payment. Nothing was taken.";
}

// Checks the payment with the network and works out the fee. Moves nothing.
export async function preparePayment(invoice: InvoiceDocument, payer: string, amount: bigint) {
  const account = await server.getAccount(payer).catch(() => {
    throw new Error("Your wallet's account isn't on testnet yet. Add free test XLM to it first.");
  });
  const fields = toFields(invoice);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(
      new Contract(invoice.vault).call(
        "pay_invoice",
        new Address(payer).toScVal(),
        new Address(invoiceAddress(invoice.vault, fields.id)).toScVal(),
        toStruct(fields),
        nativeToScVal(amount, { type: "i128" }),
        nativeToScVal(fromBase64(invoice.signature)),
      ),
    )
    .setTimeout(300)
    .build();

  const simulation = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(simulation)) throw new Error(explain(simulation.error));
  if (BigInt(simulation.minResourceFee) > 4_000_000_000n) {
    throw new Error("Testnet's fees are too high for a wallet payment right now. Try again later.");
  }
  const prepared = rpc.assembleTransaction(tx, simulation).build();
  return { xdr: prepared.toXDR(), fee: BigInt(prepared.fee) };
}

export async function submitPayment(signedXdr: string): Promise<string> {
  const tx = TransactionBuilder.fromXDR(signedXdr, PASSPHRASE) as Transaction;
  const sent = await server.sendTransaction(tx);
  if (sent.status === "TRY_AGAIN_LATER") throw new Error("The network is busy. Nothing was taken. Try again.");
  if (sent.status === "ERROR") throw new Error("The network refused this payment. Nothing was taken.");
  const result = await server.pollTransaction(sent.hash, { attempts: 40 });
  if (result.status === "FAILED") throw new Error("The payment failed. Only the network fee was taken.");
  if (result.status !== "SUCCESS") {
    throw new Error("The network hasn't confirmed this yet. Reload the page before you pay again.");
  }
  return sent.hash;
}
