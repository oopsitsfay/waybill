// Deploys the built vault to testnet with XLM as its token, checks it, and records
// the ID in deployments/testnet.json. The owner secret is read from the environment
// and never printed. The two ML-DSA keys are public keys.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  Address, Asset, BASE_FEE, Keypair, Networks, Operation, TransactionBuilder, contract, nativeToScVal, rpc, xdr,
} from "@stellar/stellar-sdk";

const RPC_URL = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
const DAILY_LIMIT = BigInt(process.env.DAILY_LIMIT ?? 100_0000000); // 100 XLM
const MAX_FEE = BigInt(process.env.MAX_FEE_XLM ?? 5000) * 10_000_000n; // per transaction
const networkPassphrase = Networks.TESTNET;
const path = (p) => new URL(`../${p}`, import.meta.url);

function required(name) {
  if (!process.env[name]) throw new Error(`Set ${name}`);
  return process.env[name];
}

function publicKey(name) {
  const hex = readFileSync(required(name), "utf8").trim();
  if (!/^[0-9a-f]{3904}$/i.test(hex)) throw new Error(`${name} is not a 1952-byte hex public key`);
  return Buffer.from(hex, "hex");
}

const owner = Keypair.fromSecret(required("OWNER_SECRET"));
const invoiceKey = publicKey("INVOICE_KEY_FILE");
const payoutKey = publicKey("PAYOUT_KEY_FILE");
if (invoiceKey.equals(payoutKey)) throw new Error("Use two different ML-DSA keys");

const wasm = readFileSync(path("contracts/vault/target/wasm32v1-none/release/invoice_vault.wasm"));
const wasmHash = createHash("sha256").update(wasm).digest();
const token = Asset.native().contractId(networkPassphrase);

const options = {
  rpcUrl: RPC_URL,
  networkPassphrase,
  publicKey: owner.publicKey(),
  ...contract.basicNodeSigner(owner, networkPassphrase),
};

const server = new rpc.Server(RPC_URL);

// A transaction's own fee field is 32 bits (about 429 XLM). Testnet rent can cost more
// than that when the network holds too much state. A fee-bump's fee is 64 bits, so
// attach the simulated resources to the inner transaction and let the bump pay.
// The SDK refuses to build such an inner transaction, hence the XDR: the unsigned
// envelope ends with an empty ext (int32 0) and an empty signature list (int32 0).
function withFeeBump(unsigned, transactionData) {
  const envelope = Buffer.from(unsigned.toEnvelope().toXDR());
  const inner = TransactionBuilder.fromXDR(
    Buffer.concat([
      envelope.subarray(0, -8),
      Buffer.from([0, 0, 0, 1]),
      Buffer.from(transactionData, "base64"),
      Buffer.alloc(4),
    ]).toString("base64"),
    networkPassphrase,
  );
  inner.sign(owner);
  return TransactionBuilder.buildFeeBumpTransaction(owner, "200", inner, networkPassphrase);
}

async function send(label, makeOperation) {
  const build = async (auth) =>
    new TransactionBuilder(await server.getAccount(owner.publicKey()), { fee: BASE_FEE, networkPassphrase })
      .addOperation(makeOperation(auth))
      .setTimeout(120)
      .build();
  const unsigned = await build();
  const simulation = await server._simulateTransaction(unsigned);
  if (simulation.error) throw new Error(`${label}: ${simulation.error}`);

  const fee = BigInt(simulation.minResourceFee);
  console.log(`${label}: resource fee ${Number(fee) / 1e7} XLM`);
  if (fee > MAX_FEE) throw new Error(`${label}: fee is over MAX_FEE_XLM, stopping`);

  let tx;
  if (fee < 4_000_000_000n) {
    tx = await server.prepareTransaction(unsigned);
  } else {
    const auth = simulation.results[0].auth.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64"));
    tx = withFeeBump(await build(auth), simulation.transactionData);
  }
  tx.sign(owner);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") throw new Error(`${label}: not accepted (${sent.status})`);
  const result = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (result.status !== "SUCCESS") throw new Error(`${label}: ${result.status} ${sent.hash}`);
  return { hash: sent.hash, value: result.returnValue };
}

const alreadyUploaded = await server.getContractWasmByHash(wasmHash).then(() => true, () => false);
if (alreadyUploaded) console.log("Code is already on the network");
else await send("Upload", () => Operation.uploadContractWasm({ wasm }));

// One salt for the whole run: a new one would change the address after simulation.
const salt = randomBytes(32);
const deployed = await send("Deploy", (auth) =>
  Operation.createCustomContract({
    auth,
    salt,
    address: new Address(owner.publicKey()),
    wasmHash,
    constructorArgs: [
      new Address(owner.publicKey()).toScVal(),
      nativeToScVal(invoiceKey),
      nativeToScVal(payoutKey),
      new Address(token).toScVal(),
      nativeToScVal(DAILY_LIMIT, { type: "i128" }),
    ],
  }),
);
const vault = Address.fromScVal(deployed.value).toString();

// Read it back from the network before recording it.
const client = await contract.Client.from({ ...options, contractId: vault });
const storedKey = (await client.invoice_key()).result;
if (!Buffer.from(storedKey).equals(invoiceKey)) throw new Error("Invoice key onchain doesn't match");
if ((await client.nonce()).result !== 0n) throw new Error("Unexpected nonce");

const record = {
  network: "testnet",
  vault,
  owner: owner.publicKey(),
  token,
  dailyLimit: DAILY_LIMIT.toString(),
  wasmSha256: wasmHash.toString("hex"),
  deployTx: deployed.hash,
};
mkdirSync(path("deployments"), { recursive: true });
writeFileSync(path("deployments/testnet.json"), JSON.stringify(record, null, 2) + "\n");
console.log(`Vault: ${vault}`);
