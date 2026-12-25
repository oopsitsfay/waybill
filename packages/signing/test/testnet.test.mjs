// Compares our locally built bytes with what the deployed contract returns.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Networks, contract } from "@stellar/stellar-sdk";
import { buildMessage, networkId, newInvoiceId, newSalt } from "../signing.mjs";

const { vault, owner, deployer, token } = JSON.parse(
  readFileSync(new URL("../../../deployments/testnet.json", import.meta.url), "utf8"),
);
const client = await contract.Client.from({
  rpcUrl: process.env.RPC_URL ?? "https://soroban-testnet.stellar.org",
  networkPassphrase: Networks.TESTNET,
  publicKey: deployer,
  contractId: vault,
});
const id = networkId(Networks.TESTNET);
const same = (local, onchain) =>
  assert.equal(Buffer.from(local).toString("hex"), Buffer.from(onchain).toString("hex"));

test("buildMessage matches invoice_message byte for byte", async () => {
  for (const invoiceId of [0n, 2n ** 64n - 1n, newInvoiceId()]) {
    for (const amount of [1n, 500_000_000n, 2n ** 100n]) {
      const invoice = { id: invoiceId, token, amount, expires_at: 1_800_000_000n, details_hash: newSalt() };
      same(buildMessage(id, vault, invoice), (await client.invoice_message({ invoice })).result);
    }
  }
});

test("buildMessage matches payout_message byte for byte", async () => {
  // To an account (G...) and to a contract (C...).
  for (const to of [owner, deployer, token]) {
    const payout = { nonce: 7n, token, to, amount: 500_000_000n, expires_at: 1_800_000_000n };
    same(buildMessage(id, vault, payout), (await client.payout_message({ payout })).result);
  }
});
