// Makes the invoice and payout key pairs in secrets/, which git ignores.
// Refuses to overwrite. For testnet: a real payout key belongs on the merchant's device.
import { mkdirSync, writeFileSync } from "node:fs";
import { keysFromSeed } from "@invoice-vault/signing";
import { path } from "./lib/testnet.mjs";

mkdirSync(path("secrets"), { recursive: true, mode: 0o700 });
for (const name of ["invoice", "payout"]) {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const { publicKey } = keysFromSeed(seed);
  writeFileSync(path(`secrets/${name}.seed.hex`), Buffer.from(seed).toString("hex"), { mode: 0o600, flag: "wx" });
  writeFileSync(path(`secrets/${name}.pub.hex`), Buffer.from(publicKey).toString("hex"), { flag: "wx" });
  console.log(`Wrote secrets/${name}.seed.hex (secret) and secrets/${name}.pub.hex`);
}
