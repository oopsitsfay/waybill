import Link from "next/link";
import { fingerprint } from "@invoice-vault/signing";
import NewInvoice from "@/components/NewInvoice";
import { fromHex } from "@/lib/document";
import { formatAmount, formatDate } from "@/lib/format";
import { getMerchant, listInvoices } from "@/lib/invoices";
import { requireMerchant } from "@/lib/session";
import { signOutAction } from "@/app/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard" };

export default async function Dashboard() {
  await requireMerchant();
  const [merchant, invoices] = await Promise.all([getMerchant(), listInvoices()]);
  return (
    <>
      <div className="bar">
        <h1>{merchant.name}</h1>
        <form action={signOutAction}><button className="quiet">Sign out</button></form>
      </div>
      <div className="columns">
        <NewInvoice />
        <section>
          <h2>Invoices</h2>
          {invoices.length === 0 ? <p>No invoices yet. Create one and it will show here.</p> : (
            <ul className="invoices">
              {invoices.map((invoice) => (
                <li key={invoice.id}>
                  <Link href={`/invoices/${invoice.id}`}>
                    <span className="name">{invoice.customer}</span>
                    <span className="amount">{formatAmount(BigInt(invoice.amount))} XLM</span>
                    <span className="due">Pay by {formatDate(BigInt(invoice.expires_at))}</span>
                  </Link>
                </li>
              ))}
            </ul>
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
