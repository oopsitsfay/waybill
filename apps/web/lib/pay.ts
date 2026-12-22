// Always goes through pay_invoice. A plain transfer to the W address would skip the
// contract's signature check.
import { Address, nativeToScVal } from "@stellar/stellar-sdk";
import { invoiceAddress, toStruct } from "@invoice-vault/signing";
import { prepareCall } from "./call";
import { fromBase64, toFields, type InvoiceDocument } from "./document";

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

export function preparePayment(invoice: InvoiceDocument, payer: string, amount: bigint) {
  const fields = toFields(invoice);
  return prepareCall(payer, invoice.vault, "pay_invoice", [
    new Address(payer).toScVal(),
    new Address(invoiceAddress(invoice.vault, fields.id)).toScVal(),
    toStruct(fields),
    nativeToScVal(amount, { type: "i128" }),
    nativeToScVal(fromBase64(invoice.signature)),
  ], explain);
}
