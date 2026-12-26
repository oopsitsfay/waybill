import Link from "next/link";
import { fingerprint } from "@invoice-vault/signing";
import KeepFresh from "@/components/KeepFresh";
import NewInvoice from "@/components/NewInvoice";
import SyncNotice from "@/components/SyncNotice";
import { explorer } from "@/lib/config";
import { fromHex } from "@/lib/document";
import { formatAmount, formatDate, shorten } from "@/lib/format";
import { getMerchant, listInvoices } from "@/lib/invoices";
import { listUnmatched, refreshBriefly } from "@/lib/payments";
import { requireMerchant } from "@/lib/session";
import { STATUS_TEXT, statusOf } from "@/lib/status";
import { markReviewedAction, signOutAction } from "@/app/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard" };

export default async function Dashboard() {
  await requireMerchant();
  await refreshBriefly();
  const [merchant, invoices, unmatched] = await Promise.all([getMerchant(), listInvoices(), listUnmatched()]);
  const now = BigInt(Math.floor(Date.now() / 1000));
  return (
    <>
      <div className="bar">
        <h1>{merchant.name}</h1>
        <div className="choices">
          <Link href="/payouts" className="button">Pay out</Link>
          <Link href="/assistant" className="button quiet">Assistant</Link>
          <form action={signOutAction}><button className="quiet">Sign out</button></form>
        </div>
      </div>
      <div className="columns">
        <NewInvoice />
        <section>
          <KeepFresh />
          <h2>Invoices</h2>
          <SyncNotice />
          {invoices.length === 0 ? <p>No invoices yet. Create one and it will show here.</p> : (
            <ul className="invoices">
              {invoices.map((invoice) => {
                const [amount, received, expires] = [invoice.amount, invoice.received, invoice.expires_at].map(BigInt);
                const status = statusOf(amount, received);
                const late = received < amount && expires < now;
                return (
                  <li key={invoice.id}>
                    <Link href={`/invoices/${invoice.id}`}>
                      <span className="name">{invoice.customer}</span>
                      <span className="amount">{formatAmount(amount)} XLM</span>
                      <span className="due">{late ? "Expired" : "Pay by"} {formatDate(expires)}</span>
                      <span className={`status ${status}`}>
                        {STATUS_TEXT[status]}
                        {(status === "part-paid" || status === "overpaid") && `, ${formatAmount(received)} XLM received`}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          {unmatched.length > 0 && (
            <form action={markReviewedAction} className="unmatched">
              <h2>Payments that need a look</h2>
              <p>This money reached your vault, but it doesn&apos;t match any invoice here.</p>
              <ul className="payments">
                {unmatched.map((p) => (
                  <li key={p.event_id}>
                    <input type="hidden" name="event" value={p.event_id} />
                    <span>{formatAmount(BigInt(p.amount))} XLM from {shorten(p.payer)}</span>
                    <a href={explorer("tx", p.tx_hash)} target="_blank" rel="noreferrer">See it on Stellar</a>
                    <span className="due">{p.invoice_id ? `Invoice ID ${p.invoice_id}` : "No invoice ID"}</span>
                  </li>
                ))}
              </ul>
              <button className="quiet">I&apos;ve checked these</button>
            </form>
          )}
          <h2>Your vault</h2>
          <p>Publish both of these on {merchant.website}, so customers can check that an invoice is yours.</p>
          <dl className="proof">
            <dt>Vault</dt><dd>{merchant.vault}</dd>
            <dt>Key fingerprint</dt><dd>{fingerprint(fromHex(merchant.invoice_public_key))}</dd>
          </dl>
        </section>
      </div>
    </>
  );
}
