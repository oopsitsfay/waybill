import { Asset, Networks } from "@stellar/stellar-sdk";
import deployment from "../../../deployments/testnet.json";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const VAULT = deployment.vault;
export const VAULT_LEDGER = deployment.deployLedger; // nothing was paid before this
export const XLM = Asset.native().contractId(PASSPHRASE);
// Contract code the pay page trusts to behave like our vault.
export const KNOWN_CODE = [deployment.wasmSha256];

export const REPO = "https://github.com/oopsitsfay/waybill";

export const explorer = (kind: "tx" | "contract", id: string) =>
  `https://stellar.expert/explorer/testnet/${kind}/${id}`;
