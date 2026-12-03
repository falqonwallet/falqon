<p align="left"><picture><source media="(prefers-color-scheme: dark)" srcset="public/brand/wordmark-light.svg"><img src="public/brand/wordmark-dark.svg" width="200" alt="Falqon" /></picture></p>

# Built for the quantum era.

Falqon Wallet is an experimental browser-based Solana smart account for native test SOL. A Falcon-512 signature authorizes vault withdrawals. A separate Ed25519 key pays the Solana transaction fee.

**Release status:** Public devnet vault unavailable. The Vinext site and testable protocol components build locally. The signing WASM, SBF execution and real withdrawal remain release gates. Independent security review is required for real assets.

```mermaid
flowchart LR
  subgraph Browser
    Key[Local Falcon key] --> Intent[Signed SOL withdrawal intent]
    Key --> Backup[Encrypted backup]
  end
  Payer[Isolated Ed25519 fee payer] --> Tx[Native Solana transaction]
  Intent --> Tx
  Tx --> Verify[Falqon verifier program]
  Verify --> Vault[Program-owned SOL vault]
  Vault --> Recipient[Recipient]
```

## Run the website

Use Node.js 24 and pnpm 10.10.0.

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev --host 127.0.0.1 --port 3000
```

Open http://127.0.0.1:3000. The routes are `/` (landing and architecture), `/wallet` and `/docs` (guide and protocol specification). `/technology` permanently redirects to `/#technology`. Public vault actions default to unavailable. Browser signing requires the locally built WASM.

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:rust
pnpm build
pnpm test:worker
```

The Worker check runs the built request handler in Node with a minimal binding shim. Run `pnpm start --host 127.0.0.1 --port 3000` for the Cloudflare local runtime. For Chromium QA, install Playwright 1.63.0 into an isolated tooling directory, install its Chromium build, then set `FALQON_PLAYWRIGHT_MODULE` to the absolute path to the installed `playwright` package. Run `pnpm test:browser` while the web server is listening. Screenshots go into the ignored `test-results/` directory.

## Run the vault on a local validator

Install an Agave CLI and `cargo-build-sbf` compatible with platform-tools v1.56, plus `solana-test-validator`, Rust and Emscripten. Resolve and review the Rust dependencies first. The exact direct crate versions are in the program manifest. A verified `Cargo.lock` is pending crate access.

```bash
pnpm build:wasm
./scripts/local-validator.sh
```

In a second terminal, while the validator is running:

```bash
./scripts/local-env.sh > .env.local
set -a
. ./.env.local
set +a
pnpm test:localnet
pnpm dev --host 127.0.0.1 --port 3000
```

Run the local-validator tests before using the wallet. They exercise Falcon WASM signatures against the program, check rejection paths and print real ledger evidence where the toolchain and network allow. The validator script creates a fresh local ledger and stores its disposable program keypair under ignored `.localnet/`.

## Publish and deploy

See [deployment and provenance](docs/deployment.md) for the Cloudflare and devnet commands. To publish source to an explicitly authorised remote, run the checks, review the staged files and use:

```bash
git init -b main
git add .
git diff --cached --check
git diff --cached --stat
git commit -m "Add Falqon experimental Solana wallet"
git remote add origin <authorized-repository-url>
git push -u origin main
```

Use the designated [security disclosure process](SECURITY.md). See the [architecture and wire format](docs/architecture.md), [threat model](docs/threat-model.md), [verification report](docs/verification.md), [brand assets](public/brand) and [launch video production files](media/launch). The work is licensed under [MIT](LICENSE) with [third-party notices](THIRD_PARTY_NOTICES.md).

## Verify the mainnet program yourself

The mainnet program `sTUK4siXB7PtU3vw3qXVXhukiEPLNxKteocyj6e71W1` is built reproducibly with [solana-verify](https://github.com/Ellipsis-Labs/solana-verifiable-build) in the official `solanafoundation/solana-verifiable-build:4.1.1` image. The public deployment domain is committed in `programs/falqon-vault/deployments/mainnet.hex`.

```bash
solana-verify verify-from-repo https://github.com/falqonwallet/falqon \
  --program-id sTUK4siXB7PtU3vw3qXVXhukiEPLNxKteocyj6e71W1 \
  --library-name falqon_vault \
  --base-image solanafoundation/solana-verifiable-build:4.1.1 \
  --url https://api.mainnet-beta.solana.com -- --arch v3
```

You can also compare hashes directly:
- `solana-verify get-program-hash sTUK4siXB7PtU3vw3qXVXhukiEPLNxKteocyj6e71W1`
- `solana-verify get-executable-hash target/deploy/falqon_vault.so`
