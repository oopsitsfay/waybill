import assert from "node:assert/strict";
import { test } from "node:test";
import { Networks } from "@stellar/stellar-sdk";
import {
  buildMessage, checkInvoice, checkPayout, hashDetails, invoiceAddress, keysFromSeed, networkId, newInvoiceId,
  newSalt, parseInvoiceAddress, signInvoice, signPayout,
} from "../signing.mjs";

const VAULT = "CBOU5LYFDKENOQNZ4C6P7BDHVZEZR652Y6B54KFWRL72FGHMT56OIF2N";
const OTHER = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const TESTNET = networkId(Networks.TESTNET);
const MAX_ID = 2n ** 64n - 1n;

const invoiceKeys = keysFromSeed(new Uint8Array(32).fill(1));
const payoutKeys = keysFromSeed(new Uint8Array(32).fill(2));
const invoice = {
  id: MAX_ID, token: OTHER, amount: 500_000_000n, expires_at: 1_800_000_000n,
  details_hash: new Uint8Array(32).fill(7),
};
const payout = { nonce: 0n, token: OTHER, to: VAULT, amount: 5n, expires_at: 1_800_000_000n };

test("a signed invoice checks out, and any change breaks it", () => {
  const signature = signInvoice(buildMessage(TESTNET, VAULT, invoice), invoiceKeys.secretKey);
  assert.equal(signature.length, 3309);
  const check = (network, vault, fields) =>
    checkInvoice(signature, buildMessage(network, vault, fields), invoiceKeys.publicKey);

  assert.equal(check(TESTNET, VAULT, invoice), true);
  const changes = {
    id: MAX_ID - 1n, token: VAULT, amount: 1n, expires_at: 1_900_000_000n,
    details_hash: new Uint8Array(32).fill(8),
  };
  for (const [name, value] of Object.entries(changes)) {
    assert.equal(check(TESTNET, VAULT, { ...invoice, [name]: value }), false, name);
  }
  assert.equal(check(TESTNET, OTHER, invoice), false, "vault");
  assert.equal(check(networkId(Networks.PUBLIC), VAULT, invoice), false, "network");
});

test("invoice and payout signatures can't stand in for each other", () => {
  const message = buildMessage(TESTNET, VAULT, payout);
  const good = signPayout(message, payoutKeys.secretKey);
  assert.equal(checkPayout(good, message, payoutKeys.publicKey), true);
  assert.equal(checkInvoice(good, message, payoutKeys.publicKey), false);
  assert.equal(checkPayout(signInvoice(message, payoutKeys.secretKey), message, payoutKeys.publicKey), false);
  assert.equal(checkPayout(signPayout(message, invoiceKeys.secretKey), message, payoutKeys.publicKey), false);
});

test("field order doesn't change the message", () => {
  const reversed = Object.fromEntries(Object.entries(invoice).reverse());
  assert.deepEqual(buildMessage(TESTNET, VAULT, reversed), buildMessage(TESTNET, VAULT, invoice));
});

test("numbers, missing fields and extra fields are refused", () => {
  assert.throws(() => buildMessage(TESTNET, VAULT, { ...invoice, id: 5 }), /BigInt/);
  assert.throws(() => buildMessage(TESTNET, VAULT, { ...invoice, note: "hi" }), /Not an invoice/);
  const { amount, ...missing } = invoice;
  assert.throws(() => buildMessage(TESTNET, VAULT, missing), /Not an invoice/);
});

test("W addresses keep all 64 bits of the ID", () => {
  for (const id of [0n, 1n, 2n ** 53n + 1n, MAX_ID, newInvoiceId()]) {
    const address = invoiceAddress(VAULT, id);
    assert.match(address, /^W/);
    assert.deepEqual(parseInvoiceAddress(address), { vault: VAULT, id });
  }
  assert.throws(() => invoiceAddress(VAULT, MAX_ID + 1n));
});

test("the details hash depends on the text and the salt", () => {
  const salt = newSalt();
  assert.deepEqual(hashDetails("2 x design", salt), hashDetails("2 x design", salt));
  assert.notDeepEqual(hashDetails("2 x design", salt), hashDetails("3 x design", salt));
  assert.notDeepEqual(hashDetails("2 x design", salt), hashDetails("2 x design", newSalt()));
});
