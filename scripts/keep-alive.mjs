// Keeps the vault from being archived. Stellar charges rent for stored data, and a
// vault nobody extends goes dormant about 7 days after it was deployed.
// This is a script and not part of the contract on purpose: inside pay_invoice, the
// next customer to pay would be charged the rent. Anyone can run it; it needs no
// permission from the vault. Without FUNDER_SECRET it only reports.
import { readFileSync } from "node:fs";
import { Contract, Keypair, Operation, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import { path, server, simulate, submit } from "./lib/testnet.mjs";

const LEDGERS_PER_DAY = 17_280; // one every 5 seconds
const days = Number(process.env.DAYS ?? 30);
const { vault, deployer, wasmSha256 } = JSON.parse(readFileSync(path("deployments/testnet.json"), "utf8"));

const keys = {
  vault: new Contract(vault).getFootprint(),
  code: xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmSha256, "hex") })),
};
const funder = process.env.FUNDER_SECRET ? Keypair.fromSecret(process.env.FUNDER_SECRET) : null;

async function daysLeft(key) {
  const { entries, latestLedger } = await server.getLedgerEntries(key);
  if (!entries.length) throw new Error("Not found on the network");
  return (entries[0].liveUntilLedgerSeq - latestLedger) / LEDGERS_PER_DAY;
}

for (const [name, key] of Object.entries(keys)) {
  const left = await daysLeft(key);
  console.log(`${name}: ${left > 0 ? `${left.toFixed(1)} days left` : "dormant, the next call pays to restore it"}`);
  if (left <= 0 || left >= days) continue;

  const extend = () => Operation.extendFootprintTtl({ extendTo: Math.round(days * LEDGERS_PER_DAY) });
  const footprint = new SorobanDataBuilder().setReadOnly([key]).build();
  const simulation = await simulate(funder ?? Keypair.fromPublicKey(deployer), extend, footprint);
  if (!funder) {
    console.log(`${name}: extending to ${days} days would cost up to ${Number(simulation.fee) / 1e7} XLM`);
    continue;
  }
  const result = await submit(`${name}: extending to ${days} days`, funder, extend(), simulation);
  if (result.status !== "SUCCESS") throw new Error(`${name}: ${result.status} ${result.hash}`);
  console.log(`${name}: now ${(await daysLeft(key)).toFixed(1)} days left`);
}
