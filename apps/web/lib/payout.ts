// Takes money out of the vault. All of this runs in the merchant's browser: our server never
// sees the owner's key or the payout key.
import { Address, StrKey, nativeToScVal, rpc, scValToNative } from "@stellar/stellar-sdk";
import { buildMessage, checkPayout, keysFromSeed, networkId, signPayout, toStruct } from "@invoice-vault/signing";
import { prepareCall, type Ready } from "./call";
import { PASSPHRASE, VAULT, XLM } from "./config";
import { read, server } from "./verify";

const DAY = 86_400;
const LIFETIME = 600; // seconds a signed payout stays usable

export interface VaultState {
  owner: string;
  payoutKey: Uint8Array;
  nonce: bigint;
  balance: bigint;
  smallLeft: bigint; // what small payouts can still take today (UTC)
}

const CONTRACT_ERRORS: Record<string, string> = {
  1: "That amount can't be paid out.",
  2: "This payout waited too long. Start it again.",
  7: "That's over today's limit for small payouts.",
  8: "Another payout went first. Start this one again.",
};

function explain(error: string): string {
  if (/Error\(Crypto/.test(error)) return "The vault rejected the payout key's signature. Nothing was sent.";
  const code = /Error\(Contract, #(\d+)\)/.exec(error)?.[1];
  return (code && CONTRACT_ERRORS[code]) ?? "The network refused this payout. Nothing was sent.";
}

export async function readVault(): Promise<VaultState> {
  const today = BigInt(Math.floor(Date.now() / 1000 / DAY));
  const spentKey = nativeToScVal(["Spent", XLM, today], { type: ["symbol", "address", "u64"] });
  const [instance, balance, spent] = await Promise.all([
    server.getContractInstance(VAULT),
    read(XLM, "balance", new Address(VAULT).toScVal()) as Promise<bigint>,
    server.getContractData(VAULT, spentKey, rpc.Durability.Persistent).then(
      ({ val: entry }) => (entry.type === "contractData" ? (scValToNative(entry.contractData.val) as bigint) : 0n),
      (error) => { if (error?.code === 404) return 0n; throw error; },
    ),
  ]);
  const stored = new Map((instance.storage ?? []).map((e) => [String(scValToNative(e.key)), scValToNative(e.val)]));
  const limit = stored.get(`DailyLimit,${XLM}`) as bigint;
  return {
    owner: stored.get("Owner"), payoutKey: Uint8Array.from(stored.get("PayoutKey")), nonce: stored.get("Nonce"),
    balance, smallLeft: limit > spent ? limit - spent : 0n,
  };
}

// Catches mistakes the network would only explain with a number.
export async function checkRequest(vault: VaultState, to: string, amount: bigint) {
  if (amount === 0n) throw new Error("Enter an amount above zero.");
  if (amount > vault.balance) throw new Error("The vault doesn't hold that much.");
  if (to === VAULT) throw new Error("That's the vault's own address.");
  if (StrKey.isValidEd25519PublicKey(to)) {
    await server.getAccount(to).catch(() => { throw new Error("That account isn't on testnet yet, so it can't receive XLM."); });
  } else if (!StrKey.isValidContract(to)) {
    throw new Error("Enter a full Stellar address. It starts with G or C and has 56 characters.");
  }
}

export const prepareSmall = (vault: VaultState, to: string, amount: bigint): Promise<Ready> =>
  prepareCall(vault.owner, VAULT, "payout_small", [
    new Address(XLM).toScVal(), new Address(to).toScVal(), nativeToScVal(amount, { type: "i128" }),
  ], explain);

// The seed is used for this one signature and not kept.
export function prepareLarge(vault: VaultState, to: string, amount: bigint, keyFile: string): Promise<Ready> {
  const hex = keyFile.trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error("That isn't a payout key file.");
  const keys = keysFromSeed(Uint8Array.from(hex.match(/../g)!, (byte) => parseInt(byte, 16)));
  const payout = {
    nonce: vault.nonce, token: XLM, to, amount, expires_at: BigInt(Math.floor(Date.now() / 1000) + LIFETIME),
  };
  const message = buildMessage(networkId(PASSPHRASE), VAULT, payout);
  const signature = signPayout(message, keys.secretKey);
  if (!checkPayout(signature, message, vault.payoutKey)) throw new Error("That's not this vault's payout key.");
  return prepareCall(vault.owner, VAULT, "payout_large", [toStruct(payout), nativeToScVal(signature)], explain);
}
