# Invoice Vault

Invoices on Stellar that can't be quietly altered. Each invoice has its own address and
a post-quantum signature (ML-DSA-65) from the merchant, and the vault contract checks
that signature before it takes a payment.

**Status:** stage 1 of 6, the contract. It is not audited. Don't put real money in it.

## Setup

You need Rust 1.91 or newer with the `wasm32v1-none` target, and Stellar CLI 30.0.1 or
newer.

```bash
cd contracts/vault
cargo test
stellar contract build
```

## Deploy to testnet

Build first, then `npm install` in the repo root (Node 22 or newer). The script needs two
ML-DSA-65 **public** keys, 1952 bytes each, as hex files, and the secret of a funded testnet
account. It uses testnet XLM as the token. Behind a proxy, also set `NODE_USE_ENV_PROXY=1`.

```bash
OWNER_SECRET=... INVOICE_KEY_FILE=invoice.pub.hex PAYOUT_KEY_FILE=payout.pub.hex npm run deploy:testnet
```

Uploading can be expensive: when testnet holds more state than its target, rent jumps. On
22 December 2026 the upload cost about 3,900 test XLM. The script pays through a fee-bump
when it has to, and stops if one transaction would cost more than `MAX_FEE_XLM` (5,000).

It writes the contract ID to `deployments/testnet.json`.

## Known gaps

- One token per vault.
- Keys can't be changed after deployment.
- `paid` misses tokens sent straight to a W address without `pay_invoice`.
- `void_invoice` can't be undone.
