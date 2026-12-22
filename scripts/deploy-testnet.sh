#!/usr/bin/env bash
# Builds the vault, deploys it to testnet with XLM as its token, and records the ID.
# Takes public keys only. The owner's secret stays in the Stellar CLI's own config.
set -euo pipefail
cd "$(dirname "$0")/.."

OWNER="${OWNER:-vault-owner}"                # Stellar CLI identity name
DAILY_LIMIT="${DAILY_LIMIT:-1000000000}"     # 100 XLM, in stroops
: "${INVOICE_KEY_FILE:?path to the invoice public key, in hex}"
: "${PAYOUT_KEY_FILE:?path to the payout public key, in hex}"

read_key() {
  local key
  key="$(tr -d '[:space:]' < "$1")"
  [[ "$key" =~ ^[0-9a-fA-F]{3904}$ ]] || { echo "$1 is not a 1952-byte hex public key" >&2; exit 1; }
  echo "$key"
}
invoice_key="$(read_key "$INVOICE_KEY_FILE")"
payout_key="$(read_key "$PAYOUT_KEY_FILE")"
[[ "$invoice_key" != "$payout_key" ]] || { echo "Use two different keys" >&2; exit 1; }

stellar keys address "$OWNER" >/dev/null 2>&1 || stellar keys generate "$OWNER" --network testnet --fund
owner="$(stellar keys address "$OWNER")"
token="$(stellar contract id asset --asset native --network testnet)"

(cd contracts/vault && stellar contract build)
wasm=contracts/vault/target/wasm32v1-none/release/invoice_vault.wasm

vault="$(stellar contract deploy --wasm "$wasm" --source-account "$OWNER" --network testnet -- \
  --owner "$owner" --invoice_key "$invoice_key" --payout_key "$payout_key" \
  --token "$token" --daily_limit "$DAILY_LIMIT")"

mkdir -p deployments
cat > deployments/testnet.json <<JSON
{
  "network": "testnet",
  "vault": "$vault",
  "owner": "$owner",
  "token": "$token",
  "dailyLimit": "$DAILY_LIMIT",
  "wasmSha256": "$(sha256sum "$wasm" | cut -d' ' -f1)"
}
JSON
echo "Vault: $vault"
