import Link from "next/link";
import { notFound } from "next/navigation";
import CopyLink from "@/components/CopyLink";
import { parseDetails } from "@/lib/document";
import { formatAmount, formatDate } from "@/lib/format";
import { getInvoice } from "@/lib/invoices";
import { payUrl, qrSvg } from "@/lib/link";
import { requireMerchant } from "@/lib/session";

export const metadata = { title: "Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  await requireMerchant();
  const invoice = await getInvoice((await params).id);
  if (!invoice) notFound();
  const details = parseDetails(invoice.details);
  const url = await payUrl(invoice.link_token);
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
