// The indexer against a real Postgres, in a schema of its own, with a made-up Stellar.
// Needs DATABASE_URL.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import pg from "pg";
import { Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { syncPayments, toPayment } from "../indexer/sync.ts";
import { statusOf } from "../lib/status.ts";

const VAULT = "CBOU5LYFDKENOQNZ4C6P7BDHVZEZR652Y6B54KFWRL72FGHMT56OIF2N";
const TOKEN = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const BIG = 18446744073709551615n; // the largest ID, far past what a JavaScript number holds
const source = { vault: VAULT, token: TOKEN, since: 15 };
const SCHEMA = "indexer_test";
let db;

const cursorAt = (ledger, n = 4294967295) => `${String(BigInt(ledger) << 32n).padStart(19, "0")}-${String(n).padStart(10, "0")}`;
const map = (amount, id) => xdr.ScVal.scvMap([
  new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: nativeToScVal(amount, { type: "i128" }) }),
  new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("to_muxed_id"), val: id }),
]);
const u64 = (id) => nativeToScVal(id, { type: "u64" });
const event = (ledger, value) => ({
  id: cursorAt(ledger, 0), ledger, txHash: `tx${ledger}`, ledgerClosedAt: "2026-12-22T18:17:07Z", value,
  topic: [nativeToScVal("transfer", { type: "symbol" }), nativeToScVal(Keypair.random().publicKey(), { type: "address" })],
});

// Pages like the real thing: up to `size` events after the cursor.
function stellar(events, { latest = 1000, oldest = 1, size = 100 } = {}) {
  const calls = [];
  return {
    calls, latest, oldest,
    async getHealth() { return { oldestLedger: this.oldest }; },
    async getEvents(request) {
      calls.push(request);
      const found = events.filter((e) => (request.cursor ? e.id > request.cursor : e.ledger >= request.startLedger));
      const page = found.slice(0, size);
      return { events: page, latestLedger: this.latest, cursor: found.length > size ? page.at(-1).id : cursorAt(this.latest) };
    },
  };
}
const totals = async () => Object.fromEntries((await db.query(
  "SELECT coalesce(invoice_id, 'none') AS id, sum(amount::numeric)::text AS total FROM payments GROUP BY 1",
)).rows.map((r) => [r.id, r.total]));
const state = async () => (await db.query("SELECT * FROM sync_state")).rows[0];
const stale = () => db.query("UPDATE sync_state SET synced_at = now() - interval '1 hour'");

before(async () => {
  db = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
  await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await db.query(`CREATE SCHEMA ${SCHEMA}`);
  await db.query(readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8"));
  await db.query("INSERT INTO merchants VALUES ($1, 'Test', 'example.com', '00')", [VAULT]);
});
beforeEach(() => db.query("TRUNCATE payments, sync_state"));
after(async () => { await db.query(`DROP SCHEMA ${SCHEMA} CASCADE`); await db.end(); });

test("status compares what arrived with the invoice", () => {
  assert.deepEqual([0n, 1n, 9n, 10n, 11n].map((r) => statusOf(10n, r)), ["unpaid", "part-paid", "part-paid", "paid", "overpaid"]);
});

test("only a real 64-bit ID counts as an invoice ID", () => {
  assert.equal(toPayment(event(5, map(7n, u64(BIG)))).invoiceId, BIG.toString());
  assert.equal(toPayment(event(5, map(7n, xdr.ScVal.scvString("42")))).invoiceId, null);
  const plain = toPayment(event(5, nativeToScVal(7n, { type: "i128" })));
  assert.deepEqual([plain.invoiceId, plain.amount], [null, "7"]);
});

test("adds part payments across pages, and keeps big numbers exact", async () => {
  const huge = 9007199254740993n; // changes if it ever becomes a JavaScript number
  const server = stellar([
    event(20, map(huge, u64(BIG))), event(21, map(huge, u64(BIG))), event(22, map(5n, u64(42n))),
    event(23, nativeToScVal(3n, { type: "i128" })),
  ], { size: 2 });
  await syncPayments(db, server, source);
  assert.deepEqual(await totals(), { [BIG]: (huge * 2n).toString(), 42: "5", none: "3" });
  assert.equal(server.calls.length, 2);
  assert.equal(server.calls[0].startLedger, 15);
  // It asks for this token's transfers to this vault, and nothing else.
  const [filter] = server.calls[0].filters;
  assert.deepEqual(filter.contractIds, [TOKEN]);
  assert.equal(filter.topics[0][2], nativeToScVal(VAULT, { type: "address" }).toXDR("base64"));
});

test("reading the same events again changes nothing", async () => {
  const events = [event(20, map(5n, u64(42n)))];
  await syncPayments(db, stellar(events), source);
  await db.query("UPDATE sync_state SET cursor = NULL, synced_at = NULL"); // forget our place
  await syncPayments(db, stellar(events), source);
  assert.deepEqual(await totals(), { 42: "5" });
});

test("a failure halfway saves neither the payments nor the place", async () => {
  const bad = { ...event(21, map(1n, u64(1n))), txHash: null }; // the database refuses this row
  const good = event(20, map(5n, u64(42n)));
  await assert.rejects(syncPayments(db, stellar([good, bad]), source));
  assert.deepEqual([await totals(), (await state()).cursor], [{}, null]);
  await syncPayments(db, stellar([good]), source);
  assert.deepEqual(await totals(), { 42: "5" });
});

test("picks up where it left off, and many readers at once count once", async () => {
  const events = [event(20, map(5n, u64(42n)))];
  const server = stellar(events);
  await Promise.all(Array.from({ length: 8 }, () => syncPayments(db, server, source)));
  assert.equal(server.calls.length, 1);
  events.push(event(1001, map(6n, u64(42n))));
  server.latest = 1002;
  await stale();
  await syncPayments(db, server, source);
  assert.equal(server.calls[1].cursor, cursorAt(1000));
  assert.deepEqual(await totals(), { 42: "11" });
  assert.equal((await state()).gap_since, null);
});

test("says so when Stellar dropped events before we read them", async () => {
  const server = stellar([], { latest: 1000 });
  await syncPayments(db, server, source);
  await stale();
  const last = (await state()).synced_at;
  Object.assign(server, { oldest: 5000, latest: 9000 });
  await syncPayments(db, server, source);
  assert.deepEqual((await state()).gap_since, last);
  assert.equal(server.calls[1].startLedger, 5010);
});
