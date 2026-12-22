import "server-only";
import { headers } from "next/headers";
import QRCode from "qrcode";

export async function payUrl(token: string) {
  if (process.env.APP_URL) return new URL(`/pay/${token}`, process.env.APP_URL).href;
  const list = await headers();
  const host = list.get("x-forwarded-host") ?? list.get("host");
  return `${list.get("x-forwarded-proto") ?? "http"}://${host}/pay/${token}`;
}

export const qrSvg = (url: string) => QRCode.toString(url, { type: "svg", margin: 2, errorCorrectionLevel: "M" });
