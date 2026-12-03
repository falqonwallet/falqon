#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
rustc --edition 2021 --test tests/protocol.rs -o "$work/protocol-tests"
"$work/protocol-tests"
