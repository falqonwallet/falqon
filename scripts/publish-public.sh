#!/usr/bin/env bash
# Publish this working tree to the PUBLIC repository github.com/falqonwallet/falqon.
#
# NEVER `git push` from ~/Documents/falqon. It holds secrets (.dev.vars, .env.local, .local-config/ keypairs)
# and internal notes. Publishing always goes through the clean mirror ~/Documents/falqon-public:
#   1. rsync with the exclusion list below
#   2. secret scan (fails closed)
#   3. commit as "Falqon" (falqonwallet noreply identity, set locally in that repo)
#   4. push with the falqonwallet token from ~/.config/falqon/github-token (never printed or stored in git config)
#
# Usage: scripts/publish-public.sh "Commit message"   (add --dry-run to stop before committing)
set -euo pipefail
cd "$(dirname "$0")/.."
SRC="$PWD"
DST="${FALQON_PUBLIC_DIR:-$HOME/Documents/falqon-public}"
MESSAGE="${1:?Commit message required}"
# Commits are attributed to Falqon only: no AI co-author trailers or tool attribution in public history.
if grep -qiE 'co-authored-by|claude|anthropic|generated with' <<<"$MESSAGE"; then
  echo "Commit message must not contain co-author/AI attribution lines." >&2; exit 1
fi
DRY="${2:-}"
TOKEN_FILE="$HOME/.config/falqon/github-token"

[[ -d "$DST/.git" ]] || { echo "Missing public mirror at $DST" >&2; exit 1; }
[[ "$(git -C "$DST" config user.email)" == "364525549+falqonwallet@users.noreply.github.com" ]] || { echo "Public mirror has the wrong git identity" >&2; exit 1; }

rsync -a --delete --exclude '.git' \
  --exclude '.dev.vars*' --exclude '.env' --exclude '.env.local' --exclude '.env.*.local' \
  --exclude '.local-config' --exclude '.localnet' --exclude '.next' --exclude '.pnpm-store' --exclude '.vinext' \
  --exclude '.wrangler' --exclude '.DS_Store' --exclude 'node_modules' --exclude 'dist' --exclude 'target' \
  --exclude 'test-results' --exclude 'test-ledger' --exclude 'next-env.d.ts' \
  --exclude 'AGENTS.md' --exclude 'handoff.md' --exclude 'videos' --exclude '/nftfalqon.png' --exclude '/stake' --exclude '/mobile' \
  --exclude '*.jks' --exclude '*.keystore' --exclude '*.p12' --exclude '*.apk' --exclude '*.aab' \
  --exclude '*-keypair.json' --exclude '*backup*.json' --exclude 'public/crypto/falcon-512.wasm' \
  --exclude 'media/launch/work' --exclude 'media/launch/output' --no-links \
  "$SRC/" "$DST/"

# Secret scan: every real key (base58 and JSON), every .dev.vars value, the GitHub token, personal markers.
node --input-type=module - "$DST" "$SRC" "$TOKEN_FILE" <<'JS'
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
const [dst, src, tokenFile] = process.argv.slice(2);
const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const b58 = (bytes) => { let n = 0n; for (const x of bytes) n = n * 256n + BigInt(x); let s = ""; while (n > 0n) { s = A[Number(n % 58n)] + s; n /= 58n; } for (const x of bytes) { if (x) break; s = "1" + s; } return s; };
const needles = [];
const keyFiles = [join(src, ".local-config/mainnet/program-keypair.json"), join(src, ".local-config/devnet/program-keypair.json"), join(src, ".localnet/program-keypair.json")];
const home = process.env.HOME;
for (const f of readdirSync(join(home, ".config/solana")).filter((f) => f.startsWith("falqon-") && f.endsWith(".json"))) keyFiles.push(join(home, ".config/solana", f));
for (const f of keyFiles) {
  if (!existsSync(f)) continue;
  const bytes = JSON.parse(readFileSync(f, "utf8"));
  needles.push(b58(Uint8Array.from(bytes)), b58(Uint8Array.from(bytes.slice(0, 32))), JSON.stringify(bytes).slice(1, 60));
}
for (const line of readFileSync(join(src, ".dev.vars"), "utf8").split("\n")) {
  const m = line.match(/^[A-Z0-9_]+=(.{12,})$/);
  if (m) needles.push(m[1].trim());
}
if (existsSync(tokenFile)) needles.push(readFileSync(tokenFile, "utf8").trim());
// Personal markers: the local username (from the OS), home paths, tokens, plus private extras kept in an
// ignored file so this public script never names them: .local-config/publish-markers.txt (one per line).
const { userInfo } = await import("node:os");
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const extras = existsSync(join(src, ".local-config/publish-markers.txt"))
  ? readFileSync(join(src, ".local-config/publish-markers.txt"), "utf8").split("\n").map((v) => v.trim()).filter(Boolean)
  : [];
const personal = [userInfo().username, ...extras].map((v) => new RegExp(escape(v), "i"))
  .concat([/\/Users\//, /@gmail\.com/, /github_pat_[A-Za-z0-9]/, /api[-_]?key=/i]);
let leaks = 0;
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.isSymbolicLink()) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { walk(path); continue; }
    if (statSync(path).size > 20_000_000) { console.error(`Too large to publish: ${path}`); leaks++; continue; }
    const text = readFileSync(path, "latin1");
    for (const n of needles) if (n && text.includes(n)) { console.error(`SECRET in ${path}`); leaks++; }
    if (!/\.(png|jpg|woff2|wasm|so|mp3|wav|mp4)$/.test(path)) for (const re of personal) if (re.test(text)) { console.error(`Personal marker ${re} in ${path}`); leaks++; }
  }
};
walk(dst);
if (leaks) { console.error(`Blocked: ${leaks} finding(s). Nothing was committed.`); process.exit(1); }
console.log(`Secret scan clean (${needles.length} secrets checked).`);
JS

git -C "$DST" add -A
git -C "$DST" status --short | head -40
if [[ "$DRY" == "--dry-run" ]]; then echo "Dry run: stopped before commit."; exit 0; fi
if git -C "$DST" diff --cached --quiet; then echo "Nothing to publish."; exit 0; fi
git -C "$DST" commit -q -m "$MESSAGE"
AUTH=$(printf 'x-access-token:%s' "$(tr -d '[:space:]' < "$TOKEN_FILE")" | base64)
git -C "$DST" -c credential.helper= -c http.extraHeader="Authorization: Basic $AUTH" \
  push https://github.com/falqonwallet/falqon.git main 2>&1 | grep -vi authorization
unset AUTH
git -C "$DST" log --format='Published %h by %an <%ae>' -1
