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

The script needs two ML-DSA-65 **public** keys, 1952 bytes each, as hex files. It uses
testnet XLM as the token.

```bash
INVOICE_KEY_FILE=invoice.pub.hex PAYOUT_KEY_FILE=payout.pub.hex ./scripts/deploy-testnet.sh
```

It writes the contract ID to `deployments/testnet.json`.

## Known gaps

- One token per vault.
- Keys can't be changed after deployment.
- `paid` misses tokens sent straight to a W address without `pay_invoice`.
- `void_invoice` can't be undone.
