// Two wallets: Varial (once called Freighter), a browser extension, and Albedo, which
// opens in a window and so works on phones.
import { PASSPHRASE } from "./config";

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

export async function connectAlbedo(): Promise<Wallet> {
  const { default: albedo } = await import("@albedo-link/intent");
  const { pubkey } = await albedo.publicKey({}).catch(() => {
    throw new Error("Albedo didn't share an address.");
  });
  return {
    name: "Albedo",
    address: pubkey,
    async sign(xdr) {
      const result = await albedo.tx({ xdr, pubkey, network: "testnet", submit: false }).catch(() => {
        throw new Error("The payment wasn't approved in Albedo.");
      });
      return result.signed_envelope_xdr;
    },
  };
}
