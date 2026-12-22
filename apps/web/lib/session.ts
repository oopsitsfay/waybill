import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

const COOKIE = "merchant";
const LIFETIME = 12 * 60 * 60; // seconds

function secret(name: string, minimum: number) {
  const value = process.env[name];
  if (!value || value.length < minimum) throw new Error(`${name} must be at least ${minimum} characters`);
  return value;
}

const same = (a: string, b: string) =>
  timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

// The password is part of the key, so changing it signs everyone out.
const sign = (expires: string) =>
  createHmac("sha256", secret("SESSION_SECRET", 32) + secret("DASHBOARD_PASSWORD", 12)).update(expires).digest("hex");

export async function signIn(password: string) {
  if (!same(password, secret("DASHBOARD_PASSWORD", 12))) return false;
  const expires = String(Math.floor(Date.now() / 1000) + LIFETIME);
  (await cookies()).set(COOKIE, `${expires}.${sign(expires)}`, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: LIFETIME, path: "/",
  });
  return true;
}

export async function signOut() {
  (await cookies()).delete(COOKIE);
}

// Call this first in every merchant page and action.
export async function requireMerchant() {
  const [expires = "", mac = ""] = ((await cookies()).get(COOKIE)?.value ?? "").split(".");
  const valid = /^\d+$/.test(expires) && same(mac, sign(expires)) && Number(expires) * 1000 > Date.now();
  if (!valid) redirect("/login");
}
