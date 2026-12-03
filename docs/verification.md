# Verification results

Observed on 4 December 2026, macOS arm64. Node 24.22.3, pnpm 10.10.0, web3.js 1.99.0, Vinext 1.3.0 and Vite 8.3.4. Local Solana CLI 2.3.10, SBF platform-tools v1.48.

| Check | Actual result |
| --- | --- |
| pnpm frozen install | Passed using the local pnpm store |
| Typecheck / unused identifiers | Passed |
| TypeScript tests | 6 passed. Authenticated backup round-trip, wrong password, authenticated corruption, distinct salt and IV, protocol vector, signature envelope helper, vault metadata validation, amount parsing and serialized transaction sizes |
| Rust protocol tests | 2 passed. Cross-language intent vector, nonce and expiry bounds, malformed length and increment overflow |
| Vinext Worker / client build | Passed |
| Built Worker request smoke test | Four routes returned 200 with CSP and security headers under the Node binding shim |
| Public devnet genesis query | Confirmed the documented hash through `getGenesisHash` |
| SVG and social assets | Mark inspected at 16 and 32 px and at full avatar, header and thumbnail export dimensions |
| Browser and Cloudflare runtime QA | Blocked. Vite preview could not listen on localhost (EPERM). Chromium launch was also denied by the macOS sandbox |
| WASM build and Falcon KAT/interoperability | Blocked. Emscripten is absent. The shell cannot resolve the source registry |
| SBF compile and local integration | SBPFv3 build passed with platform-tools v1.56. Local integration remains pending following the earlier validator faucet binding denial (EPERM) |
| Deploy / publish / video | Pending. No authorised public repository or devnet deployment was used. A real demo and authorised voice production are pending |

## Serialized transaction bytes

The SDK serialized and Ed25519-signed one legacy transaction for each instruction using distinct fee-payer, program, vault and recipient keys where applicable. Both instructions included the 400,000 CU request. The local fixture supplied shape-compatible public key and signature bytes to measure actual packet serialization. This was a wire-size check, so neither packet was submitted.

| Instruction | Transaction bytes | Legacy cap |
| --- | ---: | ---: |
| Initialize | 1,175 | 1,232 |
| Withdraw SOL | 967 | 1,232 |

Compute consumption, observed network fees, confirmation, account balance changes and program-level authorization outcomes are unmeasured. The integration harness is `tests/localnet.ts`.

## Vault close changes

The Falcon-authorized SOL exit preserves the 1,104-byte vault layout. Fresh vaults use version 2 and generation-aware nonces. Nine TypeScript tests and three standalone Rust protocol tests passed. A signed close transaction serializes to 967 bytes with the same compute budget instruction used for withdraw. Validator execution, transaction fees and custody results remain pending. The updated harness tests signed closure, recipient balance including rent and late deposits, fee-payer isolation, and rejection of signatures after recreating a vault.

## SBF build and live rent

On 4 December 2026, `cargo-build-sbf` 2.3.10 built the stripped Rust program with platform-tools v1.56 (Rust 1.89.0-dev), `--arch v3`, a local cache and the retained dependency lockfile. The measured artifact is `programs/falqon-vault/target/deploy/falqon_vault.so`. After the legacy v1 path was removed, the rebuilt artifact is 173,072 bytes with SHA-256 `524172178fbf6bb5b226a3493cc217aecd933be883b26a3c559ed140c923234b`. The earlier 173,280-byte build had SHA-256 `e60bf0c2…75d8`. The measurement build domain is stored locally in `.local-config/budget-deployment-domain`. No program was deployed.

The public Solana RPC returned the mainnet genesis hash and finalized rent amounts for data lengths of 36, 173,325, 173,317 and 1,104 bytes. The amounts were 833,120, 881,141,240, 881,100,600 and 6,258,560 lamports respectively. These requests succeeded via `curl`. Node's RPC fetch returned `ENOTFOUND` in the agent environment.

## Reproduce outstanding checks

1. Run `pnpm build:wasm` with Emscripten and registry access. Confirm the artifact imports only its declared CSPRNG and runtime interfaces.
2. Run `cargo check --manifest-path programs/falqon-vault/Cargo.toml` and `./scripts/local-validator.sh` with registry access and a permitted loopback environment. Record dependency and artifact hashes.
3. Set up the local environment from the README and run `pnpm test:localnet`. Repeat with independent Falcon vectors and record verification compute.
4. Run `pnpm test:browser` against the built Worker preview. Inspect desktop and mobile pages, WASM loading, backup import, lock/unlock and the local-validator flow.


## Local validator run (4 December 2026)

Environment: `solana-test-validator` 2.3.10 with SBPFv3 (`C8XZNs1…`) and Loader-v4 (`2aQJYqE…`) deactivated to mirror devnet and mainnet. The program was built with `cargo build-sbf --arch v2` (ELF `e_machine` 263, flags 2). The browser module `public/crypto/falcon-512.wasm` was built with Emscripten 7.0.1 (87,863 bytes, SHA-256 `ab9cccef…c067`). Its only imports are `env.fill_random` and `wasi_snapshot_preview1.proc_exit`.

`node tests/localnet.ts` exited 0. It covers:
- wrong-PDA init rejected
- prefunded init and duplicate init rejected
- deposit
- withdraw with exact balance changes and nonce advance
- rejection of an unrelated key's signature, altered amount, redirected recipient, expired intent, wrong nonce, corrupted signature and unknown instruction
- fee payer moving vault lamports via the System Program, or redirecting a signed withdrawal to itself, both rejected
- replay of a consumed withdrawal rejected
- close including a late deposit, with vault balance 0 and the account removed
- reinitialization starting a higher nonce generation
- replay of the old close signature rejected

| Transaction | Bytes | Compute units consumed |
| --- | ---: | ---: |
| Initialize | 1,175 | 64,263 – 65,763 |
| Withdraw SOL | 967 | 206,610 – 207,298 |
| Close vault | 967 | 204,590 – 205,625 |

Falcon-512 verification dominates, at about 200k CU. That is within the 400,000 CU request and the 1.4M transaction limit. Base fee was 5,000 lamports per transaction.

`tests/falcon-wasm.test.ts` checks WASM keygen/sign/verify, header bytes, zero padding to 666 bytes, and rejection of an altered intent, altered signature and wrong key.

## SBPF architecture

On 4 December 2026, `solana feature status` showed SBPFv3 deployment/execution **inactive on devnet and mainnet**, with SBPFv1 and SBPFv2 active. The earlier `--arch v3` artifact could not have run there, and locally it failed with `UnsupportedProgramId`. Build scripts now default to `--arch v2` (`FALQON_SBF_ARCH`). The release-shaped v2 artifact is 180,624 bytes with SHA-256 `0d939a27…001b`, built with the measurement domain. Mainnet rent re-query: program + ProgramData 0.91928188 SOL, buffer 0.91840812 SOL, **envelope 1.83773064 SOL before fees**.


## Devnet deployment (4 December 2026)

Toolchain: Agave 4.1.1 CLI (matching devnet's runtime), `cargo-build-sbf` 4.1.0, platform-tools v1.56, `--arch v3`.

With Agave 4.1.1, `solana feature status` shows SBPFv3 enabled on devnet and mainnet (`5cC3foj77CWun58pC51ebHFUWavHWKarWyR5UUik7dnC`). Devnet also disables v0–v2 deployment (SIMD-0500, epoch 1224); mainnet does not yet. The Agave 2.3.10 CLI did not know the v3 feature and rejected the v3 artifact in preflight. Its 2.3.10 test validator also could not execute it. The earlier "SBPFv3 inactive" conclusion was an artifact of that old CLI and is superseded.

| Item | Value |
| --- | --- |
| Program ID | [`6fE3XbNh2UxZxv8wP91faEsHSm535pDRAizVCBMq26Vp`](https://explorer.solana.com/address/6fE3XbNh2UxZxv8wP91faEsHSm535pDRAizVCBMq26Vp?cluster=devnet) |
| ProgramData | `7jhCykKLZiHa3WxZVKBfWKvicW8tdLZgewMMP31eR47F` |
| Upgrade authority | `BcPqEPYNnxZ5nY55MT7rovGmc29Lb8bwUC2UrpjvYbaJ` (single key, devnet) |
| Deploy signature | `42F1bQbePZZ2ZxM4361EyhNAdxyk6K3fj5NHtpsqeqasNmuVcTxvgu63pYDkAAH8P7TMzrza5Di5isduSk64rfLd` |
| Artifact | 173,072 bytes, SHA-256 `48594ab987370a7fa13e609574e613ce4b41de58165d986dfce0ebd1cc0edf95` |
| On-chain check | `solana program dump` bytes equal the local artifact; data length 173,072 |
| Deployment domain | stored in ignored `.local-config/devnet/domain` |

`tests/localnet.ts` against devnet (`FALQON_TEST_RPC`, `FALQON_TEST_FUNDER`) exited 0 and printed `ALL CHECKS PASSED`. It ran the full flow and every rejection case listed under "Local validator run". Confirmed transactions from that run:

| Transaction | Signature | Bytes | Compute units |
| --- | --- | ---: | ---: |
| Initialize | [4VQTJSJp…](https://explorer.solana.com/tx/4VQTJSJpb5TvBph81zMEJj5aWDBsbAsu74zAFH3wVgnH1B62pDafzTFLtWfVhhNzFc2pK23tmQByeWHJGgqYXDo8?cluster=devnet) | 1,175 | 65,674 |
| Withdraw SOL | [5fzSbJcC…](https://explorer.solana.com/tx/5fzSbJcCChbqveCJeyhkEQf8vvV9UnjMSyGTEdjgzkK3eB8peWVYfioAELiRHuNujUDxHgEJZMEkfRFkCtotE5nC?cluster=devnet) | 967 | 191,787 |
| Close vault | [9YLM5rft…](https://explorer.solana.com/tx/9YLM5rfth6UYMdkd1PykANW55tmrqPHqf5TVaJrqsk8FJGztVr6xFS9tR799tfBnVXbeP9w7bWdLw1NzciQimhB?cluster=devnet) | 967 | 191,193 |
| Reinitialize | [5v29tzgV…](https://explorer.solana.com/tx/5v29tzgViiCeoH3Dxi5mwdYDraseaNRjEy9yiCyU2wwTiwQoAMcR3crucV6sqoSgMdHQNVaLHqx3CNWrPfatc7id?cluster=devnet) | 1,175 | 67,478 |

The same suite also passes three consecutive times on a local Agave 4.1.1 validator. `rejectSimulation` no longer re-signs, which removed a web3.js blockhash-wait flake.
