import { isAllowed, relay } from "@/lib/relayer";
import { requireMerchant } from "@/lib/session";

export const maxDuration = 60;

export async function POST(request: Request) {
  await requireMerchant();
  // Only our own pages. A form on another site can't send JSON.
  if (!request.headers.get("content-type")?.startsWith("application/json")) return Response.json({ success: false }, { status: 415 });
  const { func, auth } = await request.json().catch(() => ({}));
  if (typeof func !== "string" || !Array.isArray(auth) || auth.length !== 1 || typeof auth[0] !== "string" || !isAllowed(func)) {
    return Response.json({ success: false, error: "That isn't something we send." }, { status: 400 });
  }
  try {
    const result = await relay(func, auth);
    return Response.json({ success: !!result.hash, ...result }, { status: result.hash ? 200 : 502 });
  } catch (error) {
    console.error(error);
    return Response.json({ success: false, error: "The fee service didn't answer. Reload the page before you try again." }, { status: 504 });
  }
}
