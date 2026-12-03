#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if ! command -v emcc >/dev/null; then
  echo "Emscripten (emcc) is required to build the Falcon-512 browser module." >&2
  exit 1
fi
emcc --version
version=0.4.1
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# Build from the pinned registry release, with its official registry checksum.
# crates.io rejects API requests without a User-Agent.
agent="falqon-wasm-build"
curl -fsSL -A "$agent" "https://crates.io/api/v1/crates/pqcrypto-falcon/$version" -o "$work/metadata.json"
curl -fsSL -A "$agent" "https://static.crates.io/crates/pqcrypto-falcon/pqcrypto-falcon-$version.crate" -o "$work/falcon.crate"
node --input-type=module - "$work" <<'JS'
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const directory = process.argv[2];
const expected = JSON.parse(readFileSync(directory + '/metadata.json')).version.checksum;
const actual = createHash('sha256').update(readFileSync(directory + '/falcon.crate')).digest('hex');
if (actual !== expected) throw new Error('Falcon source archive failed checksum validation');
JS
tar -xf "$work/falcon.crate" -C "$work"
source_dir="$work/pqcrypto-falcon-$version/pqclean"
falcon="$source_dir/crypto_sign/falcon-512/clean"
common="$source_dir/common"
emcc -O2 -fwrapv -ffp-contract=off --no-entry -sSTANDALONE_WASM=1 -sSTACK_SIZE=262144 \
  '-sEXPORTED_FUNCTIONS=["_falqon_public","_falqon_secret","_falqon_message","_falqon_signature","_falqon_keygen","_falqon_sign","_falqon_verify","_falqon_clear"]' \
  -I"$falcon" -I"$common" "$falcon"/*.c "$common/fips202.c" packages/falcon/bridge.c \
  -o "$work/falcon-512.wasm"
mkdir -p public/crypto
cp "$falcon/LICENSE" public/crypto/PQClean-Falcon-LICENSE.txt
cp "$work/falcon-512.wasm" public/crypto/falcon-512.wasm
shasum -a 256 public/crypto/falcon-512.wasm
