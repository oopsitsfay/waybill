import "server-only";
import { headers } from "next/headers";
import QRCode from "qrcode";

export async function payUrl(token: string) {
  // On Vercel, always link to the public address: preview addresses need a Vercel login.
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const base = process.env.APP_URL || (vercel && `https://${vercel}`);
  if (base) return new URL(`/pay/${token}`, base).href;
  const list = await headers();
  const host = list.get("x-forwarded-host") ?? list.get("host");
  return `${list.get("x-forwarded-proto") ?? "http"}://${host}/pay/${token}`;
}

export const qrSvg = (url: string) => QRCode.toString(url, { type: "svg", margin: 2, errorCorrectionLevel: "M" });
