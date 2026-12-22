import { getInvoice, toDocument } from "@/lib/invoices";
import { requireMerchant } from "@/lib/session";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireMerchant();
  const invoice = await getInvoice((await params).id);
  if (!invoice) return new Response("Not found", { status: 404 });
  return new Response(JSON.stringify(toDocument(invoice), null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="invoice-${invoice.id}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
