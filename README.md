# Waxbill

Waxbill is an invoicing and payments app on Stellar. Every invoice gets its own Stellar
address and is signed by the merchant with a post-quantum signature (ML-DSA). The contract
checks that signature before it takes a payment, so an altered invoice is rejected.

**Status:** the contract, signing, dashboard, pay page, automatic payment status and payouts work on
testnet. The assistant (stage 6) is built but not yet tried with the real model. A passkey owns the vault on the test site. It is not audited. Don't put real money in it.

## Setup

You need Rust 1.91 or newer with the `wasm32v1-none` target, and Stellar CLI 30.0.1 or
newer.

```bash
cd contracts/vault
cargo test
stellar contract build
```

Then in the repo root, with Node 22 or newer:

```bash
npm install
npm test
npm run test:testnet
```

`test:testnet` compares the bytes we sign with what the deployed contract returns.

## Try it on testnet

`npm run keys:new` makes an invoice and a payout key pair in `secrets/`, which git
ignores. Behind a proxy, set `NODE_USE_ENV_PROXY=1` for the commands below.

**Deploy a vault.** Build the contract first. `OWNER_SECRET` is the secret of a funded
testnet account. The token is testnet XLM, and the result goes to
`deployments/testnet.json`.

```bash
OWNER_SECRET=... INVOICE_KEY_FILE=secrets/invoice.pub.hex PAYOUT_KEY_FILE=secrets/payout.pub.hex npm run deploy:testnet
```

**Pay an invoice.** This signs a 50 XLM invoice, sends an altered copy that the contract
rejects, then pays the real one from a new funded account.

```bash
INVOICE_SEED_FILE=secrets/invoice.seed.hex npm run pay:testnet
```

First run on 22 December 2026:
[altered copy, rejected](https://stellar.expert/explorer/testnet/tx/d45af7daedd69c7b99921d14fcc4a34bebc34c3023591c9a2892d6243767e2b7),
[real invoice, paid](https://stellar.expert/explorer/testnet/tx/138fb2a01a330042afaccd2ae58363b687cb222a47d020761897f8116dbda695).

Uploading can be expensive: when testnet holds more state than its target, rent jumps. On
22 December 2026 the upload cost about 3,900 test XLM. The script pays through a fee-bump
when it has to, and stops if one transaction would cost more than `MAX_FEE_XLM` (5,000).

## Run the app

You need Postgres. Copy `apps/web/.env.example` to `apps/web/.env.local` and fill it in.

```bash
cd apps/web
npm run db:setup
npm run dev
```

- `/` is the public homepage. Set `DEMO_PAY_TOKEN` to link a sample invoice from it.
- `/dashboard` is for the merchant, behind a password.
- `/pay/<token>` is the public pay page. The browser checks the invoice against the
  vault on Stellar itself, so it doesn't rely on our server being honest.
- `/check` does the same for an invoice file, such as one that arrived by email.

`npm run build && npm run test:e2e` runs the whole journey in a browser and pays a real
testnet invoice. It needs Playwright installed globally, with `NODE_PATH=$(npm root -g)`.
Varial and Albedo are stand-ins there. The test wallet is the real one: a throwaway account
in the browser with free test XLM, so anyone can try paying with nothing installed.

### Payment status

`indexer/sync.ts` reads the token's transfer events from Stellar and saves each one once.
It runs when a dashboard page is open (every 10 seconds) and once a day at `/api/sync`,
because Stellar drops events after about 7 days. Payments that match no invoice are listed
on the dashboard for the merchant to check. `npm test` in `apps/web` tests it against your
Postgres, in a schema of its own.

### Payouts

`/payouts` sends money out of the vault. Up to the daily limit it needs the owner's approval.
Above that it also needs the payout key. Both key files are opened in the merchant's browser
and never sent to the server. `npm run test:payouts` in `apps/web` makes real payouts back to
the owner, and proves the vault refuses a large one with a bad signature. It needs
`OWNER_SECRET` and `PAYOUT_SEED_FILE`. Don't put those in `.env.local`, and don't run it at the
same time as `test:e2e`: they use the same vault.

**With a passkey.** "Make a passkey" on that page creates a smart account on Stellar that obeys
the merchant's fingerprint, face or device PIN. A vault's owner can't be changed, so deploy a new
vault with `VAULT_OWNER` set to the account's address. `OWNER_SECRET` then only pays for the
deployment. OpenZeppelin's relayer pays the fees, through `/api/relay`. A passkey only works on
the web address it was made on. It uses `smart-account-kit`, which hasn't been audited.

To test payouts by passkey, run `test:payouts` with `PASSKEY_FILE` set, which saves a test passkey.
Deploy a vault for it with `RECORD_FILE` set to a scratch file, so the real record isn't replaced.
Then set `NEXT_PUBLIC_VAULT` and `NEXT_PUBLIC_VAULT_LEDGER`, build, and run `test:payouts` again.

### On Vercel

Create a project with `apps/web` as its root directory, connect a Neon database to it, and
add the other settings from `.env.example`. Each build creates or updates the tables and
checks that the invoice key matches the vault. Never add the payout seed or the owner's key.

The test site is https://waxbill.vercel.app. To run the browser test against it, set
`BASE_URL` to that address. Pushes to `claude/` branches don't publish by themselves.

### Assistant

`/assistant` answers the merchant's questions with Qwen, an open model that Groq runs for free. It lists late, part-paid and overpaid
invoices, drafts invoices and reminders, and explains a rejected invoice file. It has six tools
(`apps/web/agent/tools.ts`). None of them signs, pays, voids, sends or saves anything, and the
verdict on a file comes from the same code as the pay page. The invoices a question needs,
including customer names, are sent to Groq.

Set `AGENT_API_KEY` and `AGENT_MODEL` to switch it on. `npm run test:agent` in `apps/web`
uses a stand-in for the model that obeys a hostile note, and checks that nothing comes of it.

## Known gaps

- A transfer sent straight to a W address shows on the dashboard, but the pay page doesn't
  count it and still asks for the full amount.
- The dashboard has one shared password and no limit on attempts, so use a long random one.

- One token per vault.
- Keys can't be changed after deployment.
- `paid` misses tokens sent straight to a W address without `pay_invoice`.
- `void_invoice` can't be undone.
- The vault goes dormant about 7 days after it is deployed or last extended. It isn't
  lost, but the next caller pays to restore it. The merchant should run
  `npm run keep-alive:testnet`: on its own it reports the days left and the cost, and
  with `FUNDER_SECRET` set it extends to `DAYS` (30). It isn't built into the contract
  because the rent would then land on whichever customer pays next.
