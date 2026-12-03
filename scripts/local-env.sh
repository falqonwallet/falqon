#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
address="$(solana-keygen pubkey .localnet/program-keypair.json)"
domain="$(cat .localnet/domain)"
genesis="$(solana genesis-hash --url http://127.0.0.1:8899)"
printf '%s\n' "VITE_FALQON_ENABLE_VAULT=true" "VITE_FALQON_CLUSTER=local" \
  "VITE_FALQON_PROGRAM_ID=$address" "VITE_FALQON_DEPLOYMENT_DOMAIN=$domain" "VITE_FALQON_GENESIS_HASH=$genesis"
