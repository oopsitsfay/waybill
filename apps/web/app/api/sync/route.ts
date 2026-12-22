import { refreshPayments } from "@/lib/payments";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Vercel calls this once a day, so payments are saved before Stellar drops them (about
// 7 days) even if nobody opens the dashboard. It's public, but it says nothing about the
// payments, and the indexer checks Stellar at most once every few seconds.
export async function GET() {
  await refreshPayments();
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
