import "server-only";
import { randomBytes } from "node:crypto";
import {
  buildMessage, checkInvoice, invoiceAddress, keysFromSeed, networkId, newInvoiceId, newSalt, signInvoice,
} from "@invoice-vault/signing";
import { PASSPHRASE, VAULT, XLM } from "./config";
import { db } from "./db";
import { fromHex, toFields, toHex, type Details, type InvoiceDocument } from "./document";

export interface Merchant { vault: string; name: string; website: string; invoice_public_key: string }

export interface InvoiceRow {
  id: string; vault: string; link_token: string; address: string; token: string; amount: string;
  expires_at: string; customer: string; details: string; salt: string; signature: string; void: boolean;
  created_at: Date; received: string;
}

// "received" adds up what the indexer saw arrive for each invoice.
const SELECT = `SELECT i.*, (SELECT coalesce(sum(p.amount::numeric), 0)::text FROM payments p
  WHERE p.vault = i.vault AND p.invoice_id = i.id) AS received FROM invoices i`;

export async function getMerchant(): Promise<Merchant> {
  const { rows } = await db().query<Merchant>("SELECT * FROM merchants WHERE vault = $1", [VAULT]);
  if (!rows[0]) throw new Error("No merchant yet. Run npm run db:setup");
  return rows[0];
}

export const listInvoices = async () =>
  (await db().query<InvoiceRow>(`${SELECT} WHERE i.vault = $1 ORDER BY i.created_at DESC LIMIT 200`, [VAULT])).rows;

export const getInvoice = async (id: string) =>
  (await db().query<InvoiceRow>(`${SELECT} WHERE i.vault = $1 AND i.id = $2`, [VAULT, id])).rows[0];

export const getInvoiceByLink = async (token: string) =>
  (await db().query<InvoiceRow>(`${SELECT} WHERE i.link_token = $1`, [token])).rows[0];

export const toDocument = (row: InvoiceRow): InvoiceDocument => ({
  version: 1, network: "testnet", vault: row.vault, id: row.id, token: row.token, amount: row.amount,
  expiresAt: row.expires_at, details: row.details, salt: row.salt, signature: row.signature,
});

export async function createInvoice(input: Omit<Details, "merchant"> & { expiresAt: bigint }): Promise<string> {
  const merchant = await getMerchant();
  const seed = process.env.INVOICE_KEY_SEED?.trim() ?? "";
  if (!/^[0-9a-f]{64}$/i.test(seed)) throw new Error("INVOICE_KEY_SEED is not set correctly");
  const keys = keysFromSeed(fromHex(seed));

  const id = newInvoiceId();
  const details: Details = {
    merchant: { name: merchant.name, website: merchant.website },
    customer: input.customer, lines: input.lines, note: input.note,
  };
  const unsigned = {
    version: 1 as const, network: "testnet" as const, vault: VAULT, id: id.toString(), token: XLM,
    amount: input.lines.reduce((sum, line) => sum + BigInt(line.amount), 0n).toString(),
    expiresAt: input.expiresAt.toString(), details: JSON.stringify(details), salt: toHex(newSalt()), signature: "",
  };
  const fields = toFields(unsigned);
  const message = buildMessage(networkId(PASSPHRASE), VAULT, fields);
  const signature = signInvoice(message, keys.secretKey);
  // Catches a seed that isn't the one this vault was set up with.
  if (!checkInvoice(signature, message, fromHex(merchant.invoice_public_key))) {
    throw new Error("INVOICE_KEY_SEED doesn't match this vault");
  }

  await db().query(
    `INSERT INTO invoices (id, vault, link_token, address, token, amount, expires_at, customer, details, salt,
       details_hash, signature) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      unsigned.id, VAULT, randomBytes(18).toString("base64url"), invoiceAddress(VAULT, id), XLM, unsigned.amount,
      unsigned.expiresAt, input.customer, unsigned.details, unsigned.salt, toHex(fields.details_hash),
      Buffer.from(signature).toString("base64"),
    ],
  );
  return unsigned.id;
}
