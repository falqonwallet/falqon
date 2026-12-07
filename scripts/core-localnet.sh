#!/usr/bin/env bash
# Metaplex Core transfer test: a throwaway local validator cloning the Core program from mainnet, a fresh deploy of
# the vault program, then tests/localnet-core.ts. Needs FALQON_MAINNET_RPC_URL (from .dev.vars).
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.dev.vars; set +a
work="$(mktemp -d)"
trap 'kill "${validator:-0}" 2>/dev/null || true; rm -rf "$work"' EXIT
if [[ -n "${CORE_SO:-}" ]]; then
  domain="${CORE_DOMAIN:?CORE_DOMAIN required with CORE_SO}"
  mkdir -p "$work/build" && cp "$CORE_SO" "$work/build/falqon_vault.so"
else
  domain="$(tr -d '[:space:]' < .local-config/devnet/domain)"
  FALQON_DEPLOYMENT_DOMAIN="$domain" cargo build-sbf --manifest-path programs/falqon-vault/Cargo.toml \
    --tools-version v1.56 --arch v3 --sbf-out-dir "$work/build" >/dev/null
fi
solana-keygen new --no-bip39-passphrase --silent -o "$work/program.json"
solana-keygen new --no-bip39-passphrase --silent -o "$work/payer.json"
solana-test-validator --reset --quiet --ledger "$work/ledger" --bind-address 127.0.0.1 --url "$FALQON_MAINNET_RPC_URL" \
  --deactivate-feature LoaderV4WasAbandoned11111111111111111111111 \
  --clone-upgradeable-program CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d \
  --mint "$(solana-keygen pubkey "$work/payer.json")" >/dev/null 2>&1 &
validator=$!
for _ in $(seq 1 150); do solana cluster-version --url http://127.0.0.1:8899 >/dev/null 2>&1 && break; sleep 1; done
solana program deploy --url http://127.0.0.1:8899 --keypair "$work/payer.json" --program-id "$work/program.json" \
  "$work/build/falqon_vault.so" >/dev/null
CORE_PROGRAM_ID="$(solana-keygen pubkey "$work/program.json")" CORE_DOMAIN="$domain" node tests/localnet-core.ts
