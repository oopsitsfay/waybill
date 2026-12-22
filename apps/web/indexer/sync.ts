// Reads payments from Stellar into the database.
// It counts the token's transfer events only. pay_invoice also makes our own InvoicePaid
// event for the same money, and a transfer sent straight to a W address doesn't.
import { nativeToScVal, rpc, scValToNative } from "@stellar/stellar-sdk";
import type { Pool } from "pg";

export interface Source { vault: string; token: string; since: number }
type Server = Pick<rpc.Server, "getEvents" | "getHealth">;
type Event = Pick<rpc.Api.EventResponse, "id" | "topic" | "value" | "txHash" | "ledgerClosedAt">;

const FRESH = 5; // seconds. Many open dashboards still make one check.
const PAGES = 40; // Stellar searches about 10,000 ledgers a page and keeps about 120,000
const TIMEOUT = 15_000; // a page with nothing in it can take 10 seconds

const ledgerOf = (cursor: string) => Number(BigInt(cursor.split("-")[0]) >> 32n);

export function toPayment(event: Event) {
  const value = scValToNative(event.value) as bigint | { amount: bigint; to_muxed_id?: unknown };
  const { amount, to_muxed_id: id } = typeof value === "bigint" ? { amount: value, to_muxed_id: undefined } : value;
  return {
    eventId: event.id,
    // A memo can also be text or bytes. Only a real 64-bit ID can be an invoice.
    invoiceId: typeof id === "bigint" ? id.toString() : null,
    payer: String(scValToNative(event.topic[1])),
    amount: amount.toString(),
    txHash: event.txHash,
    paidAt: event.ledgerClosedAt,
  };
}

async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Stellar didn't answer")), TIMEOUT); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

// Reads one page. Returns true when there's nothing more to do.
async function readPage(db: Pool, server: Server, { vault, token, since }: Source): Promise<boolean> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    // The lock means two readers never work on the same page. The second one leaves it to the first.
    const { rows: [state] } = await client.query<{ cursor: string | null; fresh: boolean | null }>(
      `SELECT cursor, synced_at > now() - make_interval(secs => $2) AS fresh
       FROM sync_state WHERE vault = $1 FOR UPDATE SKIP LOCKED`, [vault, FRESH],
    );
    if (!state || state.fresh) { await client.query("COMMIT"); return true; }

    const { oldestLedger } = await inTime(server.getHealth());
    const missed = state.cursor !== null && ledgerOf(state.cursor) + 1 < oldestLedger;
    const from = state.cursor && !missed ? { cursor: state.cursor } : { startLedger: Math.max(oldestLedger + 10, since) };
    const page = await inTime(server.getEvents({
      ...from,
      filters: [{
        type: "contract",
        contractIds: [token],
        topics: [[
          nativeToScVal("transfer", { type: "symbol" }).toXDR("base64"), "*",
          nativeToScVal(vault, { type: "address" }).toXDR("base64"), "*",
        ]],
      }],
      limit: 100,
    }));

    for (const event of page.events) {
      const p = toPayment(event);
      await client.query(
        `INSERT INTO payments (event_id, vault, invoice_id, payer, amount, tx_hash, paid_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (event_id) DO NOTHING`,
        [p.eventId, vault, p.invoiceId, p.payer, p.amount, p.txHash, p.paidAt],
      );
    }
    const done = ledgerOf(page.cursor) >= page.latestLedger;
    await client.query(
      `UPDATE sync_state SET cursor = $2, synced_at = CASE WHEN $3 THEN now() ELSE synced_at END,
         gap_since = CASE WHEN $4 THEN coalesce(gap_since, synced_at, now()) ELSE gap_since END
       WHERE vault = $1`, [vault, page.cursor, done, missed],
    );
    await client.query("COMMIT");
    return done;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function syncPayments(db: Pool, server: Server, source: Source): Promise<void> {
  await db.query("INSERT INTO sync_state (vault) VALUES ($1) ON CONFLICT DO NOTHING", [source.vault]);
  for (let page = 0; page < PAGES; page++) if (await readPage(db, server, source)) return;
}
