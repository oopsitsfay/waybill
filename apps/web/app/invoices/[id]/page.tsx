import Link from "next/link";
import { notFound } from "next/navigation";
import CopyLink from "@/components/CopyLink";
import KeepFresh from "@/components/KeepFresh";
import SyncNotice from "@/components/SyncNotice";
import { explorer } from "@/lib/config";
import { parseDetails } from "@/lib/document";
import { formatAmount, formatDate, shorten } from "@/lib/format";
import { getInvoice } from "@/lib/invoices";
import { payUrl, qrSvg } from "@/lib/link";
import { listPayments, refreshBriefly } from "@/lib/payments";
import { requireMerchant } from "@/lib/session";
import { STATUS_TEXT, statusOf } from "@/lib/status";

export const metadata = { title: "Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  await requireMerchant();
  await refreshBriefly();
  const invoice = await getInvoice((await params).id);
  if (!invoice) notFound();
  const details = parseDetails(invoice.details);
  const url = await payUrl(invoice.link_token);
  const payments = await listPayments(invoice.id);
  const [amount, received] = [BigInt(invoice.amount), BigInt(invoice.received)];
  const status = statusOf(amount, received);
  return (
    <>
      <p><Link className="back" href="/dashboard">All invoices</Link></p>
      <div className="bar"><h1>{invoice.customer}</h1><p className="big">{formatAmount(BigInt(invoice.amount))} XLM</p></div>
      <div className="columns">
        <section className="panel share">
          <div className="qr" role="img" aria-label="QR code for the pay page" dangerouslySetInnerHTML={{ __html: await qrSvg(url) }} />
          <p>Your customer scans this or opens the link. Anyone with the link can read the invoice.</p>
          <div className="choices">
            <CopyLink url={url} />
            <a className="button quiet" href={url}>Open pay page</a>
            <a className="button quiet" href={`/invoices/${invoice.id}/file`}>Download signed file</a>
          </div>
        </section>
        <section>
          <KeepFresh />
          <h2>Payments</h2>
          <SyncNotice />
          <p className={`status ${status}`} role="status">
            {STATUS_TEXT[status]}
            {status === "part-paid" && `, ${formatAmount(amount - received)} XLM left`}
            {status === "overpaid" && ` by ${formatAmount(received - amount)} XLM`}
          </p>
          {payments.length > 0 && (
            <ul className="payments">
              {payments.map((p) => (
                <li key={p.event_id}>
                  <span>{formatAmount(BigInt(p.amount))} XLM from {shorten(p.payer)}</span>
                  <a href={explorer("tx", p.tx_hash)} target="_blank" rel="noreferrer">See it on Stellar</a>
                  <span className="due">{formatDate(BigInt(Math.floor(p.paid_at.getTime() / 1000)))}</span>
                </li>
              ))}
            </ul>
          )}
          <h2>Details</h2>
          <table>
            <tbody>
              {details.lines.map((line, i) => (
                <tr key={i}><td>{line.description}</td><td>{formatAmount(BigInt(line.amount))}</td></tr>
              ))}
            </tbody>
          </table>
          {details.note && <p className="note">{details.note}</p>}
          <dl className="proof">
            <dt>Pay by</dt><dd>{formatDate(BigInt(invoice.expires_at))}</dd>
            <dt>Invoice ID</dt><dd>{invoice.id}</dd>
            <dt>Invoice address</dt><dd>{invoice.address}</dd>
          </dl>
        </section>
      </div>
    </>
  );
}
