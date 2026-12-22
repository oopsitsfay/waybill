import "server-only";
import { headers } from "next/headers";
import QRCode from "qrcode";

// On Vercel, always link to the public address: preview addresses need a Vercel login.
const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
export const siteUrl = process.env.APP_URL || (vercel && `https://${vercel}`) || undefined;

export async function payUrl(token: string) {
  if (siteUrl) return new URL(`/pay/${token}`, siteUrl).href;
  const list = await headers();
  const host = list.get("x-forwarded-host") ?? list.get("host");
  return `${list.get("x-forwarded-proto") ?? "http"}://${host}/pay/${token}`;
}

export const qrSvg = (url: string) => QRCode.toString(url, { type: "svg", margin: 2, errorCorrectionLevel: "M" });
