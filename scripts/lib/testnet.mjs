// Sends testnet transactions for the scripts in this folder.
import { readFileSync } from "node:fs";
import { BASE_FEE, Networks, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";

export const RPC_URL = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
export const networkPassphrase = Networks.TESTNET;
export const server = new rpc.Server(RPC_URL);
const MAX_FEE = BigInt(process.env.MAX_FEE_XLM ?? 5000) * 10_000_000n; // per transaction

export const path = (p) => new URL(`../../${p}`, import.meta.url);

export function required(name) {
  if (!process.env[name]) throw new Error(`Set ${name}`);
  return process.env[name];
}

// Reads a hex file named by an environment variable.
export function hexFile(name, bytes) {
  const hex = readFileSync(required(name), "utf8").trim();
  if (!/^[0-9a-f]*$/i.test(hex) || hex.length !== bytes * 2) throw new Error(`${name} is not ${bytes} bytes of hex`);
  return Buffer.from(hex, "hex");
}

// Attaches resources to an unsigned transaction and lets a fee-bump pay for them.
// A transaction's own fee field is 32 bits (about 429 XLM), and testnet rent can cost
// more than that when the network holds too much state. A fee-bump's fee is 64 bits.
// The SDK refuses to build such an inner transaction, hence the XDR: the unsigned
// envelope ends with an empty ext (int32 0) and an empty signature list (int32 0).
function withFeeBump(unsigned, transactionData, source) {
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
  inner.sign(source);
  return TransactionBuilder.buildFeeBumpTransaction(source, "200", inner, networkPassphrase);
}

async function build(source, operation, sorobanData) {
  const account = await server.getAccount(source.publicKey());
  const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase })
    .addOperation(operation)
    .setTimeout(120);
  if (sorobanData) builder.setSorobanData(sorobanData);
  return builder.build();
}

// makeOperation(auth) must return the same operation every time, plus the given auth.
// Only operations that don't call a contract need sorobanData, to name their entries.
export async function simulate(source, makeOperation, sorobanData) {
  const result = await server._simulateTransaction(await build(source, makeOperation(), sorobanData));
  if (result.error) throw new Error(result.error);
  return {
    fee: BigInt(result.minResourceFee),
    transactionData: result.transactionData,
    auth: (result.results?.[0]?.auth ?? []).map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64")),
  };
}

// Submits with resources from an earlier simulation and returns the final result,
// whether it succeeded or failed onchain.
export async function submit(label, source, operation, { fee, transactionData }) {
  console.log(`${label}: resource fee up to ${Number(fee) / 1e7} XLM`);
  if (fee > MAX_FEE) throw new Error(`${label}: fee is over MAX_FEE_XLM, stopping`);
  const tx = withFeeBump(await build(source, operation), transactionData, source);
  tx.sign(source);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") throw new Error(`${label}: not accepted (${sent.status})`);
  return { hash: sent.hash, ...(await server.pollTransaction(sent.hash, { attempts: 30 })) };
}

export async function send(label, source, makeOperation) {
  const simulation = await simulate(source, makeOperation);
  const result = await submit(label, source, makeOperation(simulation.auth), simulation);
  if (result.status !== "SUCCESS") throw new Error(`${label}: ${result.status} ${result.hash}`);
  return { hash: result.hash, value: result.returnValue, ledger: result.ledger };
}
