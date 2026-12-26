import Link from "next/link";
import { isReady } from "@/agent/run";
import Assistant from "@/components/Assistant";
import { requireMerchant } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Assistant" };

export default async function AssistantPage() {
  await requireMerchant();
  return (
    <div className="narrow">
      <p><Link className="back" href="/dashboard">Dashboard</Link></p>
      <h1>Assistant</h1>
      <p>It finds late payers, drafts invoices and reminders, and explains why an invoice was rejected. It holds no keys: you sign and send everything yourself.</p>
      {!isReady() && <p className="caution">The assistant isn&apos;t switched on yet. You can still check an invoice file here.</p>}
      <Assistant />
      <p className="due">Your question and the invoices it needs, including customer names, are sent to Groq, which runs the Qwen AI model. Groq says it doesn&apos;t train on them.</p>
    </div>
  );
}
