import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { Address, StrKey, hash, nativeToScVal } from "@stellar/stellar-sdk";

const INVOICE_CTX = new TextEncoder().encode("invoice-vault/invoice/v1");
const PAYOUT_CTX = new TextEncoder().encode("invoice-vault/payout/v1");

const FIELD_TYPES = {
  id: ["symbol", "u64"], nonce: ["symbol", "u64"], expires_at: ["symbol", "u64"],
  amount: ["symbol", "i128"], details_hash: ["symbol", "bytes"],
  token: ["symbol", "address"], to: ["symbol", "address"],
};
const INVOICE_FIELDS = ["amount", "details_hash", "expires_at", "id", "token"];
const PAYOUT_FIELDS = ["amount", "expires_at", "nonce", "to", "token"];

// An invoice or payout as the contract's struct. Rejects missing or extra fields,
// and JavaScript numbers, which can't hold a 64-bit ID.
export function toStruct(fields) {
  const names = Object.keys(fields).sort();
  const same = (expected) => names.join() === expected.join();
  if (!same(INVOICE_FIELDS) && !same(PAYOUT_FIELDS)) {
    throw new TypeError(`Not an invoice or payout: ${names.join(", ")}`);
  }
  for (const name of ["id", "nonce", "expires_at", "amount"]) {
    if (name in fields && typeof fields[name] !== "bigint") throw new TypeError(`${name} must be a BigInt`);
  }
  const type = Object.fromEntries(names.map((k) => [k, FIELD_TYPES[k]]));
  return nativeToScVal(fields, { type });
}

// networkId = sha256 of the network passphrase (32 bytes)
export const networkId = (passphrase) => new Uint8Array(hash(Buffer.from(passphrase)));

// The same bytes as the contract's invoice_message and payout_message.
export function buildMessage(networkId, vault, fields) {
  const tuple = nativeToScVal([Buffer.from(networkId), new Address(vault), toStruct(fields)]);
  return new Uint8Array(tuple.toXDR());
}

// A key pair from a 32-byte seed. Store the seed, never print it.
export const keysFromSeed = (seed) => ml_dsa65.keygen(seed);

export const signInvoice = (msg, secretKey) => ml_dsa65.sign(msg, secretKey, { context: INVOICE_CTX });

export const signPayout = (msg, secretKey) => ml_dsa65.sign(msg, secretKey, { context: PAYOUT_CTX });

export const checkInvoice = (sig, msg, publicKey) =>
  ml_dsa65.verify(sig, msg, publicKey, { context: INVOICE_CTX });

export const checkPayout = (sig, msg, publicKey) =>
  ml_dsa65.verify(sig, msg, publicKey, { context: PAYOUT_CTX });

// Random invoice ID. Keep it as a BigInt or string, never a JS number.
export const newInvoiceId = () => crypto.getRandomValues(new BigUint64Array(1))[0];

export const newSalt = () => crypto.getRandomValues(new Uint8Array(32));

// The only trace of the private details that goes onchain. Takes text, not an object:
// store the exact text, so the hash can always be recomputed.
export function hashDetails(text, salt) {
  if (typeof text !== "string") throw new TypeError("details must be text");
  if (salt.length !== 32) throw new TypeError("salt must be 32 bytes");
  return new Uint8Array(hash(Buffer.concat([salt, Buffer.from(text, "utf8")])));
}

// Vault contract (C...) + invoice ID = the invoice's own address (W...)
export function invoiceAddress(vault, id) {
  const raw = Buffer.alloc(40);
  Buffer.from(StrKey.decodeContract(vault)).copy(raw, 0);
  raw.writeBigUInt64BE(id, 32);
  return StrKey.encodeMuxedContract(new Uint8Array(raw));
}

// The reverse: W... back to its vault and invoice ID.
export function parseInvoiceAddress(address) {
  const raw = Buffer.from(StrKey.decodeMuxedContract(address));
  return { vault: StrKey.encodeContract(raw.subarray(0, 32)), id: raw.readBigUInt64BE(32) };
}
