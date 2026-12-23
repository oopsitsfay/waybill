// Creates the tables and the merchant row. Safe to run again.
// Checks that INVOICE_KEY_SEED is the key the vault onchain expects.
import { readFileSync } from "node:fs";
import pg from "pg";
import { Networks, contract } from "@stellar/stellar-sdk";
import { fingerprint, keysFromSeed } from "@invoice-vault/signing";

const required = (name) => process.env[name] || (() => { throw new Error(`Set ${name}`); })();
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

const deployment = JSON.parse(read("../../../deployments/testnet.json"));
const vault = process.env.NEXT_PUBLIC_VAULT || deployment.vault;
const seed = required("INVOICE_KEY_SEED").trim();
if (!/^[0-9a-f]{64}$/i.test(seed)) throw new Error("INVOICE_KEY_SEED is not 32 bytes of hex");
const publicKey = Buffer.from(keysFromSeed(Uint8Array.from(Buffer.from(seed, "hex"))).publicKey);

const client = await contract.Client.from({
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: Networks.TESTNET,
  contractId: vault,
});
const onchain = Buffer.from((await client.invoice_key()).result);
if (!onchain.equals(publicKey)) throw new Error("INVOICE_KEY_SEED doesn't match the vault's invoice key");

const db = new pg.Client({ connectionString: required("DATABASE_URL") });
await db.connect();
await db.query(read("schema.sql"));
await db.query(
  `INSERT INTO merchants (vault, name, website, invoice_public_key) VALUES ($1, $2, $3, $4)
   ON CONFLICT (vault) DO UPDATE SET name = $2, website = $3, invoice_public_key = $4`,
  [vault, required("MERCHANT_NAME"), required("MERCHANT_WEBSITE"), publicKey.toString("hex")],
);
await db.end();
console.log(`Ready. Publish these on ${process.env.MERCHANT_WEBSITE}:`);
console.log(`  Vault ${vault}\n  Key   ${fingerprint(publicKey)}`);
