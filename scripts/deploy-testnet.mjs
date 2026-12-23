// Deploys the built vault to testnet with XLM as its token, checks it, and records
// the ID in deployments/testnet.json. The owner secret is read from the environment
// and never printed. The two ML-DSA keys are public keys.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Address, Asset, Keypair, Operation, StrKey, contract, nativeToScVal } from "@stellar/stellar-sdk";
import { RPC_URL, hexFile, networkPassphrase, path, required, send, server } from "./lib/testnet.mjs";

const DAILY_LIMIT = BigInt(process.env.DAILY_LIMIT ?? 100_0000000); // 100 XLM

const deployer = Keypair.fromSecret(required("OWNER_SECRET")); // pays for the deployment
// Who controls the vault. Set it to a passkey account from the Pay out page, or leave it out to use the deployer.
const owner = process.env.VAULT_OWNER ?? deployer.publicKey();
if (!StrKey.isValidContract(owner) && !StrKey.isValidEd25519PublicKey(owner)) throw new Error("VAULT_OWNER isn't a Stellar address");
const recordFile = process.env.RECORD_FILE ?? path("deployments/testnet.json");
const invoiceKey = hexFile("INVOICE_KEY_FILE", 1952);
const payoutKey = hexFile("PAYOUT_KEY_FILE", 1952);
if (invoiceKey.equals(payoutKey)) throw new Error("Use two different ML-DSA keys");

const wasm = readFileSync(path("contracts/vault/target/wasm32v1-none/release/invoice_vault.wasm"));
const wasmHash = createHash("sha256").update(wasm).digest();
const token = Asset.native().contractId(networkPassphrase);

const alreadyUploaded = await server.getContractWasmByHash(wasmHash).then(() => true, () => false);
if (alreadyUploaded) console.log("Code is already on the network");
else await send("Upload", deployer, () => Operation.uploadContractWasm({ wasm }));

// One salt for the whole run: a new one would change the address after simulation.
const salt = randomBytes(32);
const deployed = await send("Deploy", deployer, (auth) =>
  Operation.createCustomContract({
    auth,
    salt,
    address: new Address(deployer.publicKey()),
    wasmHash,
    constructorArgs: [
      new Address(owner).toScVal(),
      nativeToScVal(invoiceKey),
      nativeToScVal(payoutKey),
      new Address(token).toScVal(),
      nativeToScVal(DAILY_LIMIT, { type: "i128" }),
    ],
  }),
);
const vault = Address.fromScVal(deployed.value).toString();

// Read it back from the network before recording it.
const client = await contract.Client.from({
  rpcUrl: RPC_URL,
  networkPassphrase,
  publicKey: deployer.publicKey(),
  contractId: vault,
});
const storedKey = (await client.invoice_key()).result;
if (!Buffer.from(storedKey).equals(invoiceKey)) throw new Error("Invoice key onchain doesn't match");
if ((await client.nonce()).result !== 0n) throw new Error("Unexpected nonce");

const record = {
  network: "testnet",
  vault,
  owner,
  deployer: deployer.publicKey(),
  token,
  dailyLimit: DAILY_LIMIT.toString(),
  wasmSha256: wasmHash.toString("hex"),
  deployTx: deployed.hash,
  deployLedger: deployed.ledger,
};
mkdirSync(path("deployments"), { recursive: true });
writeFileSync(recordFile, JSON.stringify(record, null, 2) + "\n");
console.log(`Vault: ${vault}`);
