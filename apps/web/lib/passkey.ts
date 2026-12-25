// The vault's owner as a passkey: a fingerprint, face or device PIN. The owner is a small
// smart account on Stellar that only obeys that passkey. A relayer pays the network fees.
import { TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import type { AuthDigestSigner } from "smart-account-kit";
import { ACCOUNT_CODE, PASSKEY_VERIFIER, PASSPHRASE, RPC_URL } from "./config";
import { codeHash, read, server } from "./verify";

const RELAY = "/api/relay";
const RULE = 0; // the account's only rule: this passkey may approve anything
const VALID_LEDGERS = 60; // about 5 minutes

// Load before a tap. Phones only show the passkey prompt straight after one.
export const loadKit = () => import("smart-account-kit");

export interface Passkey { account: string; credential: Uint8Array; keyData: Uint8Array }

// Reads who controls the account from Stellar. Stops unless it's exactly one passkey.
export async function readPasskey(account: string): Promise<Passkey> {
  const [code, count, rule] = await Promise.all([
    codeHash(account), read(account, "get_context_rules_count"), readRule(account),
  ]);
  const [kind, verifier, keyData] = (rule.signers[0] ?? []) as [string, string, Uint8Array];
  if (code !== ACCOUNT_CODE || Number(count) !== 1 || rule.signers.length !== 1 || rule.policies.length !== 0
    || kind !== "External" || verifier !== PASSKEY_VERIFIER || keyData.length <= 65) {
    throw new Error("This account isn't controlled by one passkey.");
  }
  // 65 bytes of public key, then the ID the device knows the passkey by.
  return { account, keyData: Uint8Array.from(keyData), credential: Uint8Array.from(keyData.slice(65)) };
}

const readRule = async (account: string) =>
  (await read(account, "get_context_rule", nativeToScVal(RULE, { type: "u32" }))) as { signers: unknown[][]; policies: unknown[] };

// Says what to do about it. The part in brackets is for whoever is helping.
function whyNot(error: unknown): string {
  const { name = "", message = "", cause } = (error ?? {}) as Error;
  const code = (cause as Error | undefined)?.name ?? name;
  if (code === "NotAllowedError") {
    return "Your device didn't make a passkey. It may have been cancelled or timed out, or this device has no screen lock set. (NotAllowedError)";
  }
  return `Your device couldn't make a passkey. (${code || "Error"}: ${message.slice(0, 160)})`;
}

// Browsers inside other apps often can't use passkeys. Returns what's missing, or nothing.
export async function passkeyProblem(): Promise<string> {
  if (!window.PublicKeyCredential) {
    return `This browser can't use passkeys. If you opened this page from inside another app, open ${location.host} in Chrome or Safari instead.`;
  }
  const ready = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
  return ready ? "" : "This device has no fingerprint, face or screen lock set up for this browser. Turn one on in your device's settings, or open this page in Chrome or Safari on your phone.";
}

export async function createPasskey(name: string): Promise<string> {
  const { MemoryStorage, SmartAccountKit } = await loadKit();
  const kit = new SmartAccountKit({
    rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE, accountWasmHash: ACCOUNT_CODE, webauthnVerifierAddress: PASSKEY_VERIFIER,
    relayerUrl: RELAY, storage: new MemoryStorage(), rpId: location.hostname, rpName: "Waxbill", indexerUrl: false,
  });
  // "required" saves it to the device's password manager, so it reaches the owner's other devices.
  const made = await kit.createWallet("Waxbill", name, { autoSubmit: true, authenticatorSelection: { residentKey: "required" } })
    .catch((error) => { throw new Error(whyNot(error)); });
  if (!made.submitResult?.success) {
    console.error(made.submitResult?.error);
    throw new Error("The passkey was made, but its account couldn't be set up on Stellar. Try again.");
  }
  // The address comes from public data, so make sure this passkey is what ended up in control.
  const { keyData } = await readPasskey(made.contractId);
  if (!made.publicKey.every((byte, i) => byte === keyData[i])) throw new Error("The new account isn't controlled by your passkey. Don't use it.");
  return made.contractId;
}

function derToRaw(der: Uint8Array): Uint8Array {
  const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
  const part = (at: number) => {
    const bytes = der.slice(at + 2, at + 2 + der[at + 1]);
    return { value: bytes.reduce((n, b) => (n << 8n) | BigInt(b), 0n), next: at + 2 + der[at + 1] };
  };
  const r = part(2);
  const { value } = part(r.next);
  const s = value > ORDER / 2n ? ORDER - value : value; // Stellar only takes the smaller of the two valid forms
  const hex = r.value.toString(16).padStart(64, "0") + s.toString(16).padStart(64, "0");
  return Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16));
}

// Asks the device to approve, then sends the call through the relayer.
export async function approveWithPasskey(preparedXdr: string, ledger: number, passkey: Passkey, onApproved: () => void): Promise<string> {
  const { KNOWN_AUTH_DIGEST_SCHEMES, createExternalSigner, signAuthEntryWithSigners } = await loadKit();
  const [operation] = TransactionBuilder.fromXDR(preparedXdr, PASSPHRASE).operations;
  if (operation.type !== "invokeHostFunction" || operation.auth?.length !== 1) throw new Error("Unexpected payout. Nothing was sent.");

  const signer: AuthDigestSigner = {
    signer: createExternalSigner(PASSKEY_VERIFIER, passkey.keyData),
    async signAuthDigest(digest) {
      const answer = await navigator.credentials.get({
        publicKey: {
          challenge: Uint8Array.from(digest), rpId: location.hostname, userVerification: "required", timeout: 60_000,
          allowCredentials: [{ type: "public-key", id: Uint8Array.from(passkey.credential) }],
        },
      }).catch(() => null) as PublicKeyCredential | null;
      if (!answer) throw new Error("The payout wasn't approved. Nothing was sent.");
      const response = answer.response as AuthenticatorAssertionResponse;
      const entry = (key: string, bytes: Uint8Array) =>
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: xdr.ScVal.scvBytes(bytes) });
      const signed = xdr.ScVal.scvMap([
        entry("authenticator_data", new Uint8Array(response.authenticatorData)),
        entry("client_data", new Uint8Array(response.clientDataJSON)),
        entry("signature", derToRaw(new Uint8Array(response.signature))),
      ]);
      return signed.toXDR() as Buffer;
    },
  };
  const auth: xdr.SorobanAuthorizationEntry = await signAuthEntryWithSigners(operation.auth[0], [signer], {
    networkPassphrase: PASSPHRASE, authDigestScheme: KNOWN_AUTH_DIGEST_SCHEMES[ACCOUNT_CODE],
    contextRuleIds: [RULE], expiration: ledger + VALID_LEDGERS,
  });
  onApproved();

  const response = await fetch(RELAY, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ func: operation.func.toXDR("base64"), auth: [auth.toXDR("base64")] }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.hash) throw new Error(result.error ?? "Couldn't confirm the payout was sent. Reload the page before you try again.");
  const { status } = await server.pollTransaction(result.hash, { attempts: 40 });
  if (status === rpc.Api.GetTransactionStatus.FAILED) throw new Error("The payout failed. Nothing was sent.");
  if (status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error("The network hasn't confirmed this yet. Reload the page before you try again.");
  return result.hash;
}
