// A signed invoice as it travels: on the pay page, or as a file sent to a customer.
// Everything a payer sees comes from here and is covered by the signature. The hash
// and W address are left out on purpose: the reader works them out.
import { hashDetails, type InvoiceFields } from "@invoice-vault/signing";

export interface Details {
  merchant: { name: string; website: string };
  customer: string;
  lines: { description: string; amount: string }[]; // smallest unit
  note: string;
}

export interface InvoiceDocument {
  version: 1;
  network: "testnet";
  vault: string;
  id: string;
  token: string;
  amount: string;
  expiresAt: string;
  details: string; // the exact text that was hashed
  salt: string; // hex
  signature: string; // base64
}

export const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
export const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const digits = /^\d{1,39}$/;
const isText = (value: unknown): value is string => typeof value === "string";

// Throws unless the value has exactly the shape above. It may come from a stranger.
export function parseDocument(value: unknown): InvoiceDocument {
  const d = value as InvoiceDocument;
  const ok =
    typeof d === "object" && d !== null && d.version === 1 && d.network === "testnet" &&
    isText(d.vault) && /^C[A-Z2-7]{55}$/.test(d.vault) &&
    isText(d.token) && /^C[A-Z2-7]{55}$/.test(d.token) &&
    [d.id, d.amount, d.expiresAt].every((n) => isText(n) && digits.test(n)) &&
    isText(d.details) && d.details.length <= 20_000 &&
    isText(d.salt) && /^[0-9a-f]{64}$/.test(d.salt) &&
    isText(d.signature) && /^[A-Za-z0-9+/]{4412}$/.test(d.signature);
  if (!ok) throw new Error("This isn't a complete invoice file");
  return {
    version: 1, network: "testnet", vault: d.vault, id: d.id, token: d.token, amount: d.amount,
    expiresAt: d.expiresAt, details: d.details, salt: d.salt, signature: d.signature,
  };
}

export function parseDetails(text: string): Details {
  const d = JSON.parse(text) as Details;
  const ok =
    isText(d?.merchant?.name) && isText(d.merchant.website) && isText(d.customer) && isText(d.note) &&
    Array.isArray(d.lines) && d.lines.every((l) => isText(l?.description) && isText(l.amount) && digits.test(l.amount));
  if (!ok) throw new Error("The invoice details can't be read");
  return d;
}

export const toFields = (d: InvoiceDocument): InvoiceFields => ({
  id: BigInt(d.id),
  token: d.token,
  amount: BigInt(d.amount),
  expires_at: BigInt(d.expiresAt),
  details_hash: hashDetails(d.details, fromHex(d.salt)),
});
