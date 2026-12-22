import { notFound } from "next/navigation";
import PayInvoice from "@/components/PayInvoice";
import { getInvoiceByLink, toDocument } from "@/lib/invoices";
import { payUrl, qrSvg } from "@/lib/link";

export const metadata = { title: "Pay an invoice" };

// Public. It only hands over the signed invoice: the browser does the checking.
export default async function PayPage({ params }: { params: Promise<{ token: string }> }) {
  const invoice = await getInvoiceByLink((await params).token);
  if (!invoice) notFound();
  const url = await payUrl(invoice.link_token);
  return (
    <div className="narrow">
      <PayInvoice document={toDocument(invoice)} sample={invoice.link_token === process.env.DEMO_PAY_TOKEN} />
      <details className="phone">
        <summary>Pay on your phone instead</summary>
        <div className="qr" role="img" aria-label="QR code for this page" dangerouslySetInnerHTML={{ __html: await qrSvg(url) }} />
      </details>
    </div>
  );
}
