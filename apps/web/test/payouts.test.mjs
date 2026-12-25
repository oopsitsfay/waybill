// Pays out of the real testnet vault in a real browser. The money goes back to the deployer.
// Needs a build, .env.local, OWNER_SECRET and PAYOUT_SEED_FILE. Never put those two in .env.local.
// PASSKEY_FILE: with an owner key, a new test passkey is saved there. If the vault under test
// (NEXT_PUBLIC_VAULT) belongs to that passkey, it approves the payouts instead of the owner key.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { Address, Keypair, Operation, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { buildMessage, keysFromSeed, networkId, signPayout, toStruct } from "@invoice-vault/signing";
import { networkPassphrase, server, simulate, submit } from "../../../scripts/lib/testnet.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = 3112;
const BASE = process.env.BASE_URL || `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS;
const { vault: recorded, token: TOKEN } = JSON.parse(readFileSync(new URL("../../../deployments/testnet.json", import.meta.url), "utf8"));
const VAULT = process.env.NEXT_PUBLIC_VAULT || recorded;
const { OWNER_SECRET, PAYOUT_SEED_FILE, PASSKEY_FILE, ...appEnv } = process.env;
const owner = Keypair.fromSecret(OWNER_SECRET);
const seed = readFileSync(PAYOUT_SEED_FILE, "utf8").trim();
const i128 = (n) => nativeToScVal(n, { type: "i128" });
const file = (text) => ({ name: "key.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
let app, browser, byPasskey;

const stored = async (name) => {
  const entry = (await server.getContractInstance(VAULT)).storage.find((e) => String(scValToNative(e.key)) === name);
  return scValToNative(entry.val);
};
// Stands in for the fingerprint reader. The browser's real passkey code talks to it.
async function addReader(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: {
    protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true,
    automaticPresenceSimulation: true,
  } });
  return { cdp, authenticatorId };
}

before(async () => {
  if (!process.env.BASE_URL) app = spawn("npx", ["next", "start", "-p", String(PORT)], { stdio: ["ignore", "ignore", "inherit"], detached: true, env: appEnv });
  browser = await chromium.launch();
  byPasskey = String(await stored("Owner")).startsWith("C");
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${BASE}/login`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("The app didn't start");
});
after(async () => {
  await browser?.close();
  if (app) process.kill(-app.pid);
});

test("a small payout needs one approval, a large one also needs the payout key", async () => {
  assert.equal((await fetch(`${BASE}/payouts`, { redirect: "manual" })).status, 307);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const [errors, leaks] = [[], []];
  page.on("pageerror", (e) => errors.push(e.message));
  // Neither key may leave the browser, in any form we could recognise.
  const secrets = [OWNER_SECRET, seed, Buffer.from(seed, "hex").toString("base64")];
  page.on("request", (r) => {
    const text = r.url() + JSON.stringify(r.headers()) + (r.postData() ?? "");
    if (secrets.some((s) => text.toLowerCase().includes(s.toLowerCase()))) leaks.push(new URL(r.url()).host);
  });
  const shot = (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  const see = (text) => page.getByText(text).waitFor({ timeout: 45_000 });
  const button = (name) => page.getByRole("button", { name });
  const figure = async (label) => {
    const text = await page.locator(".totals div", { hasText: label }).locator("dd").innerText();
    return BigInt(Math.round(parseFloat(text.replaceAll(",", "")) * 1e7));
  };
  const becomes = async (label, amount) => {
    for (let i = 0; i < 50 && (await figure(label)) !== amount; i++) await new Promise((r) => setTimeout(r, 200));
    assert.equal(await figure(label), amount, label);
  };
  const fill = async (to, amount) => {
    await page.getByLabel("Send to").fill(to);
    await page.getByLabel("Amount in XLM").fill(amount);
    await button("Review").click();
  };

  await page.goto(`${BASE}/login`);
  await page.getByLabel("Password").fill(process.env.DASHBOARD_PASSWORD);
  await button("Sign in").click();
  await page.getByRole("link", { name: "Pay out" }).waitFor();
  await shot("dashboard-top");
  await page.getByRole("link", { name: "Pay out" }).click();

  // Only the owner gets further.
  const reader = await addReader(page);
  if (byPasskey) {
    await reader.cdp.send("WebAuthn.addCredential", {
      authenticatorId: reader.authenticatorId, credential: JSON.parse(readFileSync(PASSKEY_FILE, "utf8")),
    });
    await page.getByRole("heading", { name: "New payout" }).waitFor();
    assert.equal(await page.getByLabel("Owner key file").count(), 0);
  } else {
    const ownerFile = page.getByLabel("Owner key file");
    await ownerFile.setInputFiles(file("hello"));
    await see("That isn't an owner key file.");
    await ownerFile.setInputFiles(file(Keypair.random().secret()));
    await see("This vault's owner is");
    await shot("payout-owner");
    await ownerFile.setInputFiles(file(`${OWNER_SECRET}\n`));
  }

  // Mistakes are caught before anything is signed.
  await fill("GABC", "1");
  await see("Enter a full Stellar address.");
  await fill(VAULT, "1");
  await see("That's the vault's own address.");
  await fill(Keypair.random().publicKey(), "1");
  await see("That account isn't on testnet yet");
  await fill(owner.publicKey(), "999999999");
  await see("The vault doesn't hold that much.");

  // Small: one approval.
  const [held, left] = [await figure("In the vault"), await figure("Small payouts left")];
  await fill(owner.publicKey(), "1");
  await see("it only needs your approval");
  await shot("payout-small");
  if (byPasskey) {
    // Saying no on the device sends nothing.
    await reader.cdp.send("WebAuthn.setUserVerified", { authenticatorId: reader.authenticatorId, isUserVerified: false });
    await button("Approve and send").click();
    await see("The payout wasn't approved. Nothing was sent.");
    await reader.cdp.send("WebAuthn.setUserVerified", { authenticatorId: reader.authenticatorId, isUserVerified: true });
    await button("Review").click();
    await see("The network fee is paid for you.");
  }
  await button("Approve and send").click();
  await see("Sent 1.00 XLM.");
  await becomes("In the vault", held - 10_000_000n);
  await becomes("Small payouts left", left - 10_000_000n);

  // Large: there's no way to approve it until the right payout key has signed.
  const large = left; // one more than the limit has left
  await fill(owner.publicKey(), String(Number(large) / 1e7));
  await see("your approval isn't enough");
  assert.equal(await button("Approve and send").count(), 0);
  const payoutFile = page.getByLabel("Payout key file");
  await payoutFile.setInputFiles(file("11".repeat(32)));
  await see("That's not this vault's payout key.");
  assert.equal(await button("Approve and send").count(), 0);
  await shot("payout-large");
  await payoutFile.setInputFiles(file(seed));
  await see("Signed with the payout key.");
  await shot("payout-signed");

  // Meanwhile, skip our page and send one with a bad signature. The vault itself must refuse it.
  const keys = keysFromSeed(Uint8Array.from(Buffer.from(seed, "hex")));
  const nonce = await stored("Nonce");
  const payout = { nonce, token: TOKEN, to: owner.publicKey(), amount: large, expires_at: BigInt(Math.floor(Date.now() / 1000) + 600) };
  const signature = signPayout(buildMessage(networkId(networkPassphrase), VAULT, payout), keys.secretKey);
  const call = (sig) => (auth) => Operation.invokeContractFunction({
    contract: VAULT, function: "payout_large", args: [toStruct(payout), nativeToScVal(sig)], auth,
  });
  const bad = Uint8Array.from(signature);
  bad[0] ^= 1;
  await assert.rejects(simulate(owner, call(bad)), /Crypto|verification/);
  if (!byPasskey) {
    // Same resources and approval as the good one, so only the signature check can refuse it.
    const real = await simulate(owner, call(signature));
    const [approval] = real.auth;
    if (approval.rootInvocation) approval.rootInvocation.function.contractFn.args = [toStruct(payout), nativeToScVal(bad)];
    const refused = await submit("Bad signature", owner, call(bad)([approval]), real);
    assert.equal(refused.status, "FAILED");
    assert.match(JSON.stringify(refused.diagnosticEventsXdr ?? [], (_, v) => (typeof v === "bigint" ? `${v}` : v)), /failed verification.*ML_DSA_65/);
    console.log(`Large payout without a good payout signature: refused onchain, tx ${refused.hash}`);
  }
  // And the small route can't be used to get around it.
  await assert.rejects(simulate(owner, (auth) => Operation.invokeContractFunction({
    contract: VAULT, function: "payout_small", args: [new Address(TOKEN).toScVal(), new Address(owner.publicKey()).toScVal(), i128(large)], auth,
  })), /#7/);

  // The owner's account moved on, so review again, then the real one goes through.
  await button("Go back").click();
  await button("Review").click();
  await payoutFile.setInputFiles(file(seed));
  await see("Signed with the payout key.");
  await button("Approve and send").click();
  await see(/^Sent .* XLM\./);
  await becomes("In the vault", held - 10_000_000n - large);
  await shot("payout-sent");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual([errors, leaks], [[], []]);

  // Make a passkey account for a new vault.
  if (!byPasskey) {
    // When the device refuses, the page says why.
    await reader.cdp.send("WebAuthn.setUserVerified", { authenticatorId: reader.authenticatorId, isUserVerified: false });
    await button("Make a passkey").click();
    await see("Your device didn't make a passkey.");
    await reader.cdp.send("WebAuthn.setUserVerified", { authenticatorId: reader.authenticatorId, isUserVerified: true });
    // Browsers inside other apps have no passkeys at all.
    const inApp = await context.newPage();
    await inApp.addInitScript(() => { delete window.PublicKeyCredential; });
    await inApp.goto(`${BASE}/payouts`);
    await inApp.getByText("This browser can't use passkeys.").waitFor();
    await inApp.close();
    await button("Make a passkey").click();
    await see("Your passkey works.");
    await shot("passkey-made");
    const account = await page.locator(".proof dd").last().innerText();
    assert.match(account, /^C[A-Z2-7]{55}$/);
    const { credentials } = await reader.cdp.send("WebAuthn.getCredentials", { authenticatorId: reader.authenticatorId });
    assert.equal(credentials.length, 1);
    if (PASSKEY_FILE) writeFileSync(PASSKEY_FILE, JSON.stringify(credentials[0]), { mode: 0o600 });
    console.log(`Passkey account ${account}`);
  }
});

test("the fee service only sends our own calls", async () => {
  const post = (headers, body) => fetch(`${BASE}/api/relay`, { method: "POST", redirect: "manual", headers, body });
  assert.equal((await post({ "content-type": "application/json" }, "{}")).status, 307);
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Password").fill(process.env.DASHBOARD_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(`${BASE}/dashboard`);
  const func = (contract, name) => Operation.invokeContractFunction({ contract, function: name, args: [] }).body.invokeHostFunctionOp.hostFunction.toXDR("base64");
  for (const bad of [func(TOKEN, "transfer"), func(TOKEN, "payout_small"), func(VAULT, "void_invoice"), "junk"]) {
    const status = await page.evaluate((body) => fetch("/api/relay", {
      method: "POST", headers: { "content-type": "application/json" }, body,
    }).then((r) => r.status), JSON.stringify({ func: bad, auth: ["AAAA"] }));
    assert.equal(status, 400);
  }
});
