import "server-only";
import { Address, xdr } from "@stellar/stellar-sdk";
import { ACCOUNT_CODE, VAULT } from "./config";
import { db } from "./db";

// OpenZeppelin's service sends the transaction and pays its fee. Testnet keys are free.
const RELAYER = "https://channels.openzeppelin.com/testnet";

async function apiKey(): Promise<string> {
  const saved = async () => (await db().query<{ value: string }>("SELECT value FROM settings WHERE name = 'relayer_key'")).rows[0]?.value;
  const found = await saved();
  if (found) return found;
  const response = await fetch(`${RELAYER}/gen`, { signal: AbortSignal.timeout(15_000) });
  const { apiKey: made } = (await response.json()) as { apiKey?: string };
  if (!made) throw new Error("The relayer didn't give us a key");
  await db().query("INSERT INTO settings (name, value) VALUES ('relayer_key', $1) ON CONFLICT DO NOTHING", [made]);
  return (await saved())!;
}

// We only pay for two things: a payout from this vault, and setting up a passkey account.
export function isAllowed(func: string): boolean {
  try {
    const call = xdr.HostFunction.fromXDR(func, "base64");
    if (call.type === "hostFunctionTypeInvokeContract") {
      const { contractAddress, functionName } = call.invokeContract;
      return Address.fromScAddress(contractAddress).toString() === VAULT && /^payout_(small|large)$/.test(functionName.toString());
    }
    if (call.type === "hostFunctionTypeCreateContractV2") {
      const { executable } = call.createContractV2;
      return executable.type === "contractExecutableWasm" && Buffer.from(executable.wasmHash.toBytes()).toString("hex") === ACCOUNT_CODE;
    }
  } catch { /* not a call at all */ }
  return false;
}

export async function relay(func: string, auth: string[]): Promise<{ hash?: string; error?: string }> {
  const response = await fetch(`${RELAYER}/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await apiKey()}` },
    body: JSON.stringify({ params: { func, auth } }),
    signal: AbortSignal.timeout(50_000),
  });
  const body = (await response.json()) as { success?: boolean; error?: string; data?: { hash?: string } };
  if (body.success && body.data?.hash) return { hash: body.data.hash };
  console.error("Relayer refused", response.status, body.error, JSON.stringify(body.data)?.slice(0, 500));
  return { error: "The fee service refused this. Nothing was sent." };
}
