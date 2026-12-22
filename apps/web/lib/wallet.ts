// Varial (once called Freighter) is a browser extension. Albedo opens in a window, so it
// works on phones. The test wallet needs nothing installed.
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { PASSPHRASE } from "./config";
import { server } from "./verify";

export interface Wallet {
  name: string;
  address: string;
  sign(xdr: string): Promise<string>;
}

export async function connectVarial(): Promise<Wallet> {
  const varial = await import("@stellar/varial-sdk");
  const { isConnected } = await varial.isConnected();
  if (!isConnected) throw new Error("Varial isn't installed in this browser. Use Albedo instead, or install Varial.");
  const access = await varial.requestAccess();
  if (access.error || !access.address) throw new Error("Varial didn't share an address.");
  const network = await varial.getNetwork();
  if (network.networkPassphrase !== PASSPHRASE) throw new Error("Switch Varial to Testnet, then connect again.");
  return {
    name: "Varial",
    address: access.address,
    async sign(xdr) {
      const result = await varial.signTransaction(xdr, { networkPassphrase: PASSPHRASE, address: access.address });
      if (result.error || !result.signedTxXdr) throw new Error("The payment wasn't approved in Varial.");
      return result.signedTxXdr;
    },
  };
}

type Albedo = typeof import("@albedo-link/intent")["default"];
let albedo: Albedo | undefined;

// Call this before the payer taps. Phones block a window that opens after a download.
export async function loadAlbedo(): Promise<Albedo> {
  return (albedo ??= (await import("@albedo-link/intent")).default);
}

// Albedo never answers if its window is blocked or closed, so watch the window ourselves.
function inWindow<T>(request: () => Promise<T>, refused: string): Promise<T> {
  const open = window.open;
  let popup: Window | null | undefined;
  window.open = (...args) => {
    popup = open.apply(window, args);
    // Albedo's code breaks on null later, so give it a window that does nothing.
    return popup ?? ({ closed: true, postMessage() {}, close() {} } as unknown as Window);
  };
  let answer: Promise<T>;
  try { answer = request(); } finally { window.open = open; }
  let timer: ReturnType<typeof setInterval>;
  const closed = new Promise<never>((_, reject) => {
    if (popup === null) reject(new Error("Your browser blocked the Albedo window. Allow pop-ups for this site, then try again."));
    let checks = 0; // an answer can arrive just after the window closes
    timer = setInterval(() => { if (popup?.closed && ++checks > 2) reject(new Error("The Albedo window was closed.")); }, 400);
  });
  return Promise.race([answer.catch(() => { throw new Error(refused); }), closed]).finally(() => clearInterval(timer));
}

export async function connectAlbedo(): Promise<Wallet> {
  // No await when it's already loaded, so the window opens straight from the tap.
  const wallet = albedo ?? (await loadAlbedo());
  const { pubkey } = await inWindow(() => wallet.publicKey({}), "Albedo didn't share an address.");
  return {
    name: "Albedo",
    address: pubkey,
    async sign(xdr) {
      const result = await inWindow(
        () => wallet.tx({ xdr, pubkey, network: "testnet", submit: false }), "The payment wasn't approved in Albedo.",
      );
      return result.signed_envelope_xdr;
    },
  };
}

const fromKey = (key: Keypair, name: string): Wallet => ({
  name,
  address: key.publicKey(),
  async sign(xdr) {
    const tx = TransactionBuilder.fromXDR(xdr, PASSPHRASE);
    tx.sign(key);
    return tx.toXDR();
  },
});

// Testnet only: a throwaway account with free test XLM. The key stays in this tab's memory.
export async function createTestWallet(): Promise<Wallet> {
  const key = Keypair.random();
  await server.fundAddress(key.publicKey()).catch(() => {
    throw new Error("Couldn't get free test XLM. Wait a minute, then try again.");
  });
  return fromKey(key, "the test wallet");
}

// The vault owner's secret key from a file. It stays in this tab's memory.
export function openOwnerKey(text: string): Wallet {
  try {
    return fromKey(Keypair.fromSecret(text.trim()), "this page");
  } catch {
    throw new Error("That isn't an owner key file.");
  }
}
