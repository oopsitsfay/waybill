import { Asset, Networks } from "@stellar/stellar-sdk";
import deployment from "../../../deployments/testnet.json";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
// The two NEXT_PUBLIC settings point the app at another vault, to test one. Set them for the build.
export const VAULT = process.env.NEXT_PUBLIC_VAULT || deployment.vault;
// Nothing was paid before this ledger.
export const VAULT_LEDGER = Number(process.env.NEXT_PUBLIC_VAULT_LEDGER) || deployment.deployLedger;
export const XLM = Asset.native().contractId(PASSPHRASE);
// Contract code the pay page trusts to behave like our vault.
export const KNOWN_CODE = [deployment.wasmSha256];

// OpenZeppelin's smart account and passkey checker, as published by smart-account-kit for testnet.
export const ACCOUNT_CODE = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
export const PASSKEY_VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";

export const REPO = "https://github.com/oopsitsfay/waybill";

export const explorer = (kind: "tx" | "contract", id: string) =>
  `https://stellar.expert/explorer/testnet/${kind}/${id}`;
