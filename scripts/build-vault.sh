#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ! "${FALQON_DEPLOYMENT_DOMAIN:-}" =~ ^[0-9a-fA-F]{64}$ || "${FALQON_DEPLOYMENT_DOMAIN:-}" =~ ^0+$ ]]; then
  echo "Set FALQON_DEPLOYMENT_DOMAIN to the deployment's unique, nonzero 32-byte hex value." >&2
  exit 1
fi

manifest="programs/falqon-vault/Cargo.toml"
out="programs/falqon-vault/target/deploy"
# Verified 4 December 2026 with Agave 4.1.1 `solana feature status`: SBPFv3 is enabled on devnet and mainnet
# (5cC3foj77CWun58pC51ebHFUWavHWKarWyR5UUik7dnC), and devnet already disables v0-v2 deployment (SIMD-0500).
# Build with cargo-build-sbf from Agave 4.x; artifacts from the 2.3.x toolchain are rejected by the cluster.
arch="${FALQON_SBF_ARCH:-v3}"
tools="${FALQON_SBF_TOOLS:-v1.56}"
cargo build-sbf --manifest-path "$manifest" --tools-version "$tools" --arch "$arch" --sbf-out-dir "$out" -- --locked
artifact="$out/falqon_vault.so"
test -s "$artifact"
# Guard: the Falcon-512 verifier is ~95 KB. A much smaller artifact means the compiler proved
# signature parsing unreachable and stripped verification (this happened once with a wrong offset).
if [[ "$(wc -c < "$artifact")" -lt 150000 ]]; then
  echo "Artifact is suspiciously small; the Falcon verifier was likely optimized away." >&2
  exit 1
fi
printf 'SBF artifact bytes: '
wc -c < "$artifact"
shasum -a 256 "$artifact"
