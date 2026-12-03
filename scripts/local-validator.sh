#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p .localnet
if [[ -e .localnet/ledger ]]; then
  echo "A local ledger already exists. To create a fresh one, move .localnet aside." >&2
  exit 1
fi
if [[ ! -f .localnet/program-keypair.json ]]; then
  solana-keygen new --no-bip39-passphrase --silent --outfile .localnet/program-keypair.json >/dev/null
fi
if [[ ! -f .localnet/domain ]]; then
  openssl rand -hex 32 > .localnet/domain
fi
export FALQON_DEPLOYMENT_DOMAIN
FALQON_DEPLOYMENT_DOMAIN="$(cat .localnet/domain)"
address="$(solana-keygen pubkey .localnet/program-keypair.json)"
cargo build-sbf --tools-version "${FALQON_SBF_TOOLS:-v1.56}" --arch "${FALQON_SBF_ARCH:-v3}" --manifest-path programs/falqon-vault/Cargo.toml --sbf-out-dir "$PWD/.localnet"
printf 'Program: %s\nDomain: %s\n' "$address" "$FALQON_DEPLOYMENT_DOMAIN"
# Requires Agave 4.x (matching devnet/mainnet). Loader-v4 is inactive on both clusters, so keep it off locally.
exec solana-test-validator --ledger .localnet/ledger --bind-address 127.0.0.1 \
  --deactivate-feature LoaderV4WasAbandoned11111111111111111111111 \
  --bpf-program "$address" .localnet/falqon_vault.so
