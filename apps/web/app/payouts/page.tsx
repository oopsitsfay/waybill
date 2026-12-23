import Link from "next/link";
import Payout from "@/components/Payout";
import { getMerchant } from "@/lib/invoices";
import { requireMerchant } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Pay out" };

export default async function PayoutsPage() {
  await requireMerchant();
  return (
    <div className="narrow">
      <p><Link href="/dashboard" className="back">Dashboard</Link></p>
      <h1>Pay out</h1>
      <Payout business={(await getMerchant()).name} />
    </div>
  );
}
