import type { xdr } from "@stellar/stellar-sdk";

export interface InvoiceFields {
  id: bigint;
  token: string;
  amount: bigint;
  expires_at: bigint;
  details_hash: Uint8Array;
}
export interface PayoutFields {
  nonce: bigint;
  token: string;
  to: string;
  amount: bigint;
  expires_at: bigint;
}

export function toStruct(fields: InvoiceFields | PayoutFields): xdr.ScVal;
export function networkId(passphrase: string): Uint8Array;
export function buildMessage(networkId: Uint8Array, vault: string, fields: InvoiceFields | PayoutFields): Uint8Array;
export function keysFromSeed(seed: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array };
export function signInvoice(message: Uint8Array, secretKey: Uint8Array): Uint8Array;
export function signPayout(message: Uint8Array, secretKey: Uint8Array): Uint8Array;
export function checkInvoice(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean;
export function checkPayout(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean;
export function newInvoiceId(): bigint;
export function newSalt(): Uint8Array;
export function hashDetails(text: string, salt: Uint8Array): Uint8Array;
export function fingerprint(publicKey: Uint8Array): string;
export function invoiceAddress(vault: string, id: bigint): string;
export function parseInvoiceAddress(address: string): { vault: string; id: bigint };
