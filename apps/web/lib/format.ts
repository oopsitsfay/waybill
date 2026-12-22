const UNIT = 10_000_000n; // 7 decimals

// "12.5" to 125000000n. Text all the way, so nothing gets rounded.
export function parseAmount(text: string): bigint {
  const match = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(text.trim());
  if (!match) throw new Error("Enter an amount like 12.50");
  return BigInt(match[1]) * UNIT + BigInt((match[2] ?? "").padEnd(7, "0"));
}

export function formatAmount(units: bigint): string {
  const whole = (units / UNIT).toString().replace(/\B(?=(\d{3})+$)/g, ",");
  const fraction = (units % UNIT).toString().padStart(7, "0").replace(/0+$/, "");
  return `${whole}.${fraction.padEnd(2, "0")}`;
}

export const formatDate = (seconds: bigint) =>
  new Date(Number(seconds) * 1000).toLocaleString("en-GB", {
    day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC",
  }) + " UTC";

export const shorten = (address: string) => `${address.slice(0, 6)}…${address.slice(-6)}`;
