import { ask, explainError, isReady } from "@/agent/run";
import { checkFile } from "@/agent/tools";
import { refreshPayments } from "@/lib/payments";
import { requireMerchant } from "@/lib/session";

export const maxDuration = 300;

export async function POST(request: Request) {
  await requireMerchant();
  // Only our own pages. A form on another site can't send JSON.
  if (!request.headers.get("content-type")?.startsWith("application/json")) return Response.json({ error: "Send JSON." }, { status: 415 });
  const { question, file } = await request.json().catch(() => ({}));
  if (typeof question !== "string" || !question.trim() || question.length > 2_000) {
    return Response.json({ error: "Ask something in up to 2,000 characters." }, { status: 400 });
  }
  if (file !== undefined && (typeof file !== "string" || file.length > 100_000)) {
    return Response.json({ error: "That file is too big to be an invoice." }, { status: 400 });
  }
  // The check is ordinary code and is shown even when the assistant can't answer.
  const [check] = await Promise.all([file === undefined ? null : checkFile(file), refreshPayments()]);
  if (!isReady()) return Response.json({ check, error: "The assistant isn't switched on yet." }, { status: 503 });
  try {
    return Response.json({ check, ...(await ask(question.trim(), check)) });
  } catch (error) {
    return Response.json({ check, error: explainError(error) }, { status: 502 });
  }
}
