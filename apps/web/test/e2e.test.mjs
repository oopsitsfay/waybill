// The whole journey in a real browser, with real testnet payments.
// Needs: npm run build, npm run db:setup, and .env.local. Spends free test XLM only.
// Set BASE_URL to test a site that is already online. That adds an invoice to its database.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { createRequire } from "node:module";
import { Address, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc } from "@stellar/stellar-sdk";
import {
  buildMessage, hashDetails, invoiceAddress, keysFromSeed, networkId, newInvoiceId, signInvoice,
} from "@invoice-vault/signing";

const { chromium } = createRequire(import.meta.url)("playwright"); // npm i -g playwright, or a preinstalled one
const PORT = 3111;
const BASE = process.env.BASE_URL || `http://localhost:${PORT}`;
const SHOTS = process.env.SHOTS; // folder for screenshots, optional
let app, browser, merchant, payer, wallet;
let albedoAnswers = true;
const shot = (page, name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

// Stands in for the Varial extension by answering the messages its SDK sends.
async function installWallet(context) {
  await context.exposeBinding("walletSign", (_, xdr) => {
    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
    tx.sign(wallet);
    return tx.toXDR();
  });
  await context.addInitScript(({ address, networkPassphrase }) => {
    window.addEventListener("message", async ({ data }) => {
      if (data?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
      const answer = {
        REQUEST_CONNECTION_STATUS: () => ({ isConnected: true }),
        REQUEST_ACCESS: () => ({ publicKey: address }),
        REQUEST_NETWORK: () => ({ network: "TESTNET", networkPassphrase }),
        REQUEST_NETWORK_DETAILS: () => ({ networkDetails: { network: "TESTNET", networkPassphrase } }),
        SUBMIT_TRANSACTION: async () => ({
          signedTransaction: await window.walletSign(data.transactionXdr), signerAddress: address,
        }),
      }[data.type];
      if (answer) {
        window.postMessage(
          { source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: data.messageId, ...(await answer()) },
          window.location.origin,
        );
      }
    });
  }, { address: wallet.publicKey(), networkPassphrase: Networks.TESTNET });
  // Stands in for Albedo's window. The real Albedo SDK opens it and talks to it.
  await context.route("https://albedo.link/**", (route) => route.fulfill({
    contentType: "text/html",
    body: `<script>
      addEventListener("message", async ({ data }) => {
        const answer = data.intent === "tx"
          ? { signed_envelope_xdr: await walletSign(data.xdr) } : { pubkey: "${wallet.publicKey()}" };
        opener.postMessage({ albedoIntentResult: { __reqid: data.__reqid, intent: data.intent, ...answer } }, "*");
      });
      if (${albedoAnswers}) opener.postMessage({ albedo: { protocol: 3 } }, "*");
    </script>`,
  }));
}

before(async () => {
  wallet = Keypair.random();
  if (!process.env.BASE_URL) app = spawn("npx", ["next", "start", "-p", String(PORT)], { stdio: ["ignore", "ignore", "inherit"], detached: true });
  const up = (async () => {
    for (let i = 0; i < 100; i++) {
      if (await fetch(`${BASE}/login`).then((r) => r.ok, () => false)) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("The app didn't start");
  })();
  const funded = new rpc.Server("https://soroban-testnet.stellar.org").fundAddress(wallet.publicKey());
  [browser] = await Promise.all([chromium.launch(), up, funded]);
  merchant = await browser.newContext({ deviceScaleFactor: 2 });
  payer = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await installWallet(payer);
});

after(async () => {
  await browser?.close();
  if (app) process.kill(-app.pid);
});

test("merchant pages need a sign in", async () => {
  for (const path of ["/dashboard", "/invoices/1", "/invoices/1/file"]) {
    const response = await fetch(BASE + path, { redirect: "manual" });
    assert.equal(response.status, 307, path);
    assert.match(response.headers.get("location"), /\/login$/);
  }
  const forged = await fetch(`${BASE}/dashboard`, { redirect: "manual", headers: { cookie: `merchant=9999999999.${"0".repeat(64)}` } });
  assert.equal(forged.status, 307);
});

test("the homepage needs no password", async () => {
  const page = await payer.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE);
  await page.getByRole("heading", { name: "Waxbill" }).waitFor();
  // The demo signs for real in this browser, so every change must break the seal and undoing it must mend it.
  await page.getByRole("button", { name: "Sign and seal it" }).click();
  const demo = page.getByRole("article", { name: "Your invoice" });
  const verdict = page.getByRole("status");
  const back = page.getByRole("button", { name: "Put it back" });
  await demo.getByText("50.00 XLM").waitFor();
  assert.match(await verdict.innerText(), /^Verified/);
  for (const cheat of ["Add a zero to the amount", "Change what it's for", "Bill someone else", "Give it 100 more days"]) {
    await page.getByRole("button", { name: cheat }).click();
    assert.match(await verdict.innerText(), /^Do not pay/, cheat);
    await back.click();
    assert.match(await verdict.innerText(), /^Verified/, cheat);
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await shot(page, "home");
  // The sample invoice shows only when it's set up, and must run the real check.
  const samples = page.getByRole("link", { name: "Pay a sample invoice" });
  if (await samples.count()) {
    await samples.first().click();
    await page.getByRole("heading", { name: /^(Verified|Paid)$/ }).waitFor();
  }
  await page.goto(`${BASE}/check`);
  await page.getByRole("link", { name: "Waxbill home" }).click();
  await page.waitForURL(`${BASE}/`);
  assert.deepEqual(errors, []);
});

test("create, share, part-pay, pay, and refuse altered copies", async () => {
  // Merchant signs in and creates an invoice.
  const page = await merchant.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText("That password isn't right.").waitFor();
  await page.getByLabel("Password").fill(process.env.DASHBOARD_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Customer").fill("Lantern Books");
  await page.getByLabel("Item 1 description").fill("Shop sign design");
  await page.getByLabel("Item 1 amount in XLM").fill("37.5");
  await page.getByRole("button", { name: "Add an item" }).click();
  await page.getByLabel("Item 2 description").fill("Delivery");
  await page.getByLabel("Item 2 amount in XLM").fill("12.50");
  await page.getByText("Total 50.00 XLM").waitFor();
  await page.getByRole("button", { name: "Create and sign" }).click();
  await page.waitForURL(/\/invoices\/\d+$/);
  const id = page.url().split("/").pop();
  const link = await page.getByRole("link", { name: "Open pay page" }).getAttribute("href");
  await shot(page, "invoice");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download signed file" }).click(),
  ]);
  const file = JSON.parse(readFileSync(await download.path(), "utf8"));
  assert.equal(file.id, id);
  await page.goto(`${BASE}/dashboard`);
  await page.getByText("Lantern Books").first().waitFor();
  await shot(page, "dashboard");

  // This page stays open and is never reloaded. The status has to change by itself.
  const row = page.locator(`a[href="/invoices/${id}"]`);
  await row.getByText("Not paid").waitFor();

  // The ID is public onchain, so it must not open the invoice.
  assert.equal((await fetch(`${BASE}/pay/${id}`)).status, 404);

  // Payer opens the link on a phone and pays in two parts.
  const phone = await payer.newPage();
  const errors = [];
  phone.on("pageerror", (e) => errors.push(e.message));
  await phone.goto(link);
  await phone.getByRole("heading", { name: "Verified" }).waitFor();
  await phone.getByText("New to Harbour Studio?").waitFor();
  await shot(phone, "pay-verified");
  await phone.getByText("How to check").click();
  await phone.getByText("If they don't match, don't pay.").waitFor();
  await shot(phone, "pay-check");
  await phone.getByText("New to Harbour Studio?").click();

  const choose = async (amount) => {
    const part = phone.getByRole("button", { name: "Pay part of it" });
    if (await part.count()) await part.click();
    await phone.getByLabel("Amount in XLM").fill(amount);
    await phone.getByRole("button", { name: "Continue" }).click();
  };
  const send = async (amount) => {
    await phone.getByRole("heading", { name: "Ready to send?" }).waitFor({ timeout: 45_000 });
    await shot(phone, "pay-confirm");
    await phone.getByRole("button", { name: `Pay ${amount}.00 XLM` }).click();
    await phone.getByRole("heading", { name: "Payment sent" }).waitFor({ timeout: 45_000 });
  };
  const varial = phone.getByRole("button", { name: /^Varial/ });
  await choose("50.0000001");
  await phone.getByText("Only 50.00 XLM is left to pay.").waitFor();
  await choose("20");
  await shot(phone, "pay-wallet");
  await varial.click();
  await send("20");
  await phone.getByText("30.00 XLM is left to pay.").waitFor({ timeout: 45_000 });
  await phone.getByRole("heading", { name: "Verified" }).waitFor();
  assert.equal(await phone.getByText("New to Harbour Studio?").count(), 0);
  await shot(phone, "pay-part");

  await row.getByText("Part paid, 20.00 XLM received").waitFor({ timeout: 30_000 });

  await phone.getByRole("button", { name: "Pay some more" }).click();
  await choose("10");
  // A blocked or closed Albedo window must not leave the page stuck.
  const albedo = phone.getByRole("button", { name: /^Albedo/ });
  await phone.evaluate(() => { window.realOpen = window.open; window.open = () => null; });
  await albedo.click();
  await phone.getByText("Your browser blocked the Albedo window.").waitFor();
  await phone.evaluate(() => { window.open = window.realOpen; });
  albedoAnswers = false;
  const [popup] = await Promise.all([phone.waitForEvent("popup"), albedo.click()]);
  await popup.close();
  await phone.getByText("The Albedo window was closed.").waitFor();
  albedoAnswers = true;
  await albedo.click();
  await send("10");
  await phone.getByText("20.00 XLM is left to pay.").waitFor({ timeout: 45_000 });
  await phone.getByRole("button", { name: "Pay some more" }).click();

  // The rest comes from the test wallet, which needs nothing installed.
  await phone.getByRole("button", { name: "Pay 20.00 XLM" }).click();
  await phone.getByRole("button", { name: /^Test wallet/ }).click();
  await send("20");
  await phone.getByRole("heading", { name: "Paid", exact: true }).waitFor({ timeout: 45_000 });
  await shot(phone, "pay-paid");

  await row.getByText("Paid", { exact: true }).waitFor({ timeout: 30_000 });

  // Money sent straight to the token contract skips our vault. The dashboard must still see it.
  const direct = async (to, amount) => {
    const server = new rpc.Server("https://soroban-testnet.stellar.org");
    const tx = await server.prepareTransaction(
      new TransactionBuilder(await server.getAccount(wallet.publicKey()), { fee: "200", networkPassphrase: Networks.TESTNET })
        .addOperation(new Contract(file.token).call("transfer", new Address(wallet.publicKey()).toScVal(),
          new Address(to).toScVal(), nativeToScVal(amount, { type: "i128" })))
        .setTimeout(60).build(),
    );
    tx.sign(wallet);
    const { hash } = await server.sendTransaction(tx);
    assert.equal((await server.pollTransaction(hash, { attempts: 30 })).status, "SUCCESS");
    return hash;
  };
  await direct(invoiceAddress(file.vault, BigInt(id)), 10_000_000n);
  const lost = await direct(file.vault, 20_000_000n);
  await row.getByText("Overpaid, 51.00 XLM received").waitFor({ timeout: 30_000 });
  await page.locator(`a[href$="${lost}"]`).waitFor();
  await shot(page, "dashboard-paid");
  await page.getByRole("button", { name: "I've checked these" }).click();
  await page.getByRole("heading", { name: "Payments that need a look" }).waitFor({ state: "detached" });
  await row.click();
  await page.getByText("Overpaid by 1.00 XLM").waitFor();
  assert.equal(await page.locator(".payments li").count(), 4);
  await shot(page, "invoice-paid");

  // Files: the real one reads as paid, and every altered copy says do not pay.
  await phone.goto(`${BASE}/check`);
  const open = (content) =>
    phone.getByLabel("Choose an invoice file").setInputFiles({
      name: "invoice.json", mimeType: "application/json", buffer: Buffer.from(content),
    });
  await open(JSON.stringify(file));
  await phone.getByRole("heading", { name: "Paid", exact: true }).waitFor();

  const flip = (hex) => (hex[0] === "0" ? "1" : "0") + hex.slice(1);
  const altered = {
    amount: { ...file, amount: "5000000000" },
    id: { ...file, id: "12345" },
    expiry: { ...file, expiresAt: String(BigInt(file.expiresAt) + 86400n) },
    details: { ...file, details: file.details.replace("Shop sign", "Shop sigh") },
    salt: { ...file, salt: flip(file.salt) },
    signature: { ...file, signature: (file.signature[0] === "A" ? "B" : "A") + file.signature.slice(1) },
    vault: { ...file, vault: file.token },
    missing: { ...file, signature: undefined },
  };
  for (const [name, copy] of Object.entries(altered)) {
    assert.notDeepEqual(copy, file, name);
    await open(JSON.stringify(file));
    await phone.getByRole("heading", { name: "Paid", exact: true }).waitFor();
    await open(JSON.stringify(copy));
    await phone.getByRole("heading", { name: "Do not pay" }).waitFor();
    assert.equal(await phone.getByRole("button", { name: /^(Varial|Albedo|Test|Pay)/ }).count(), 0, name);
    if (name === "amount") await shot(phone, "do-not-pay");
  }
  // A slow check of the good file must not overwrite the verdict on an altered one.
  let hold = true;
  await phone.route("https://soroban-testnet.stellar.org/**", async (route) => {
    if (hold) { hold = false; await new Promise((r) => setTimeout(r, 4_000)); }
    await route.continue();
  });
  await open(JSON.stringify(file));
  await open(JSON.stringify(altered.amount));
  await phone.getByRole("heading", { name: "Do not pay" }).waitFor();
  await new Promise((r) => setTimeout(r, 7_000));
  assert.equal(await phone.getByRole("heading", { name: "Do not pay" }).count(), 1);
  await phone.unroute("https://soroban-testnet.stellar.org/**");

  // Genuine invoices that can't be paid any more.
  const resign = (changes) => {
    const copy = { ...file, ...changes };
    const message = buildMessage(networkId(Networks.TESTNET), copy.vault, {
      id: BigInt(copy.id), token: copy.token, amount: BigInt(copy.amount), expires_at: BigInt(copy.expiresAt),
      details_hash: hashDetails(copy.details, Uint8Array.from(Buffer.from(copy.salt, "hex"))),
    });
    const { secretKey } = keysFromSeed(Uint8Array.from(Buffer.from(process.env.INVOICE_KEY_SEED, "hex")));
    return { ...copy, signature: Buffer.from(signInvoice(message, secretKey)).toString("base64") };
  };
  await open(JSON.stringify(resign({ id: String(newInvoiceId()), expiresAt: "1700000000" })));
  await phone.getByRole("heading", { name: "Expired" }).waitFor();
  // Voiding needs the owner's secret key, so this part only runs with OWNER_SECRET, on a vault without a passkey.
  if (process.env.OWNER_SECRET) {
    const cancelled = resign({ id: String(newInvoiceId()) });
    await open(JSON.stringify(cancelled));
    await phone.getByRole("heading", { name: "Verified" }).waitFor();
    const owner = Keypair.fromSecret(process.env.OWNER_SECRET);
    const server = new rpc.Server("https://soroban-testnet.stellar.org");
    const tx = await server.prepareTransaction(
      new TransactionBuilder(await server.getAccount(owner.publicKey()), { fee: "200", networkPassphrase: Networks.TESTNET })
        .addOperation(new Contract(file.vault).call("void_invoice", nativeToScVal(BigInt(cancelled.id), { type: "u64" })))
        .setTimeout(60).build(),
    );
    tx.sign(owner);
    const { hash } = await server.sendTransaction(tx);
    assert.equal((await server.pollTransaction(hash, { attempts: 30 })).status, "SUCCESS");
    await open(JSON.stringify(cancelled));
    await phone.getByRole("heading", { name: "Cancelled" }).waitFor();
  }

  await open("not json");
  await phone.getByRole("heading", { name: "Do not pay" }).waitFor();

  // If Stellar can't be reached, it must not say verified.
  await phone.route("https://soroban-testnet.stellar.org/**", (route) => route.abort());
  await open(JSON.stringify(file));
  await phone.getByRole("heading", { name: "Couldn't check this invoice" }).waitFor();
  assert.deepEqual(errors, []);
});
