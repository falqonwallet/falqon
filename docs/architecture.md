# Falqon architecture

Research checked 3 December 2026. This is an experimental, unaudited SOL-only application for local validators and devnet.

## Sources and decisions

| Concern | Evidence and decision |
| --- | --- |
| Application | [Vinext documentation](https://vinext.dev/docs), [framework source](https://github.com/cloudflare/vinext) and [Cloudflare integration](https://github.com/cloudflare/vinext/tree/main/packages/cloudflare). Use the Pages Router for four routes with browser-only cryptography and a Worker security header wrapper. This checkout pins the locally verified Vinext 1.3.0 and Vite 8.3.4. |
| Solana runtime | [Transactions](https://solana.com/developers/docs/core/transactions/transaction-structure), [compute budget](https://solana.com/developers/docs/core/fees/compute-budget), [PDAs](https://solana.com/developers/docs/core/pda), [accounts](https://solana.com/docs/core/accounts). Use native Rust and target 1,232 bytes for legacy transaction compatibility. Solana documents a larger v1 format and different budget encoding. The installed Agave CLI is 2.3.10, with platform-tools v1.48 and Rust 1.84.1 for SBF. Build instructions pin v1.56 as the next validation target. [Anza recommends this toolchain](https://github.com/anza-xyz/cargo-build-sbf) for current network-compatible SBPFv3 builds. |
| Falcon | [Reference specification and sizes](https://falcon-sign.info/) and [NIST standardisation status](https://csrc.nist.gov/pqc-standardization). Falcon-512 uses NTRU lattices. NIST selected Falcon in 2022 and lists FN-DSA / FIPS 206 as in development. This design targets round-three SHAKE256 Falcon-512. |
| SBF verifier | [Blueshift 0.2.1 manifest](https://github.com/blueshift-gg/solana-falcon512/blob/master/Cargo.toml), [API and benchmarks](https://github.com/blueshift-gg/solana-falcon512). MIT, verify-only, no_std, Rust 2024 on master. The code pins [published 0.1.2](https://docs.rs/solana-falcon512/0.1.2/solana_falcon512/) pending SBF validation. Upstream documents compressed tag 0x39, a 897-byte wire key, a fixed 666-byte zero-padded verifier input, 1024-byte prepared key representation and SHAKE KATs plus PQClean cross-checks. Upstream master snapshot had 28 commits. No independent audit was established for this use. Compute from upstream's benchmark is specific to its own harness. |
| Browser signer | [pqcrypto-falcon 0.4.1 source](https://docs.rs/crate/pqcrypto-falcon/0.4.1/source/) packages the upstream PQClean clean C implementation. Use only the Falcon-512 clean directory and common FIPS 202 implementation with a Web Crypto RNG import, compiled to standalone WASM. PQClean was archived in August 2026. Treat this build as unaudited and require actual WASM ⇄ Rust interoperability before enabling the public wallet. |
| Standard SPL | [Transfer rules](https://solana.com/developers/docs/tokens/basics/transfer-tokens). Future legacy-token support needs the PDA as token authority, classic Token Program ownership checks, mint binding, deterministic ATA checks and checked transfer CPI via PDA signer. SOL-only for this checkpoint. |
| Network roadmap | [Solana Foundation, 27 April 2026](https://solana.com/news/quantum-readiness) describes research and initial implementations. A later [Foundation update](https://solana.com/news/solana-is-going-post-quantum) describes plans and prototypes. Falqon uses native Ed25519 fee-payer transactions and application-level signature verification. |

## Vault protocol and SOL exit

The PDA seeds are ASCII `falqon-v1` and SHA-256 of the exact 897-byte Falcon wire public key. Initialization supplies that full key. The program derives the canonical address, validates and prepares the key, allocates and assigns the account with PDA seeds, and stores the fingerprint and prepared key. Initialization is permissionless because the address commits to the key. A third party can fund the identical binding. Substituting a key produces a different address. A pre-funded system account can be initialized, with rent topped up by the signer. Accounts use the `FALQON02` discriminator and a 1,104-byte layout. The pre-release `FALQON01` format was never deployed, and its code path was removed before the first deployment. The program rejects any other discriminator. The program has no rotate, delegate or fee reimbursement instruction.

The SOL vault is program owned. Standard withdrawals preserve rent and debit vault lamports while crediting a writable, non-executable recipient in the same instruction as the nonce increment. The fee payer signs the native transaction and can never authorize the vault by itself. Deposit is a standard system transfer to an initialized SOL vault.

The close instruction returns all vault lamports, including rent, to the Falcon-signed recipient and clears the account data. Its signed amount is a minimum to receive. Additional credits go to the same recipient. There is no admin close instruction. A closed address can be initialized again with the same key binding.

The nonce starts at `creation slot × 2^24`. A standard withdrawal cannot increment into the next generation. Close can still succeed with an exhausted counter, and it is forbidden in the slot where the vault was created. A recreated vault therefore begins with a higher nonce generation, so signatures from an earlier generation cannot authorize it.

The signed message is exactly 178 bytes, with no length prefixes.

| Offset | Bytes | Value |
| --- | --- | --- |
| 0 | 14 | ASCII `FALQON-INTENT\0` |
| 14 | 1 | Protocol version 2 |
| 15 | 1 | Instruction 1 for withdrawal or 2 for close |
| 16 | 32 | Deployment-specific nonzero domain compiled into the program |
| 48 | 32 | Invoked program ID |
| 80 | 32 | Vault address |
| 112 | 32 | Recipient address |
| 144 | 1 | Asset type 0 for native SOL |
| 145 | 8 | Exact withdrawal amount or minimum close proceeds, u64 little endian lamports |
| 153 | 8 | Vault nonce, unsigned little endian |
| 161 | 8 | Last valid slot, unsigned little endian |
| 169 | 1 | Fee mode 0 for external payment |
| 170 | 8 | Reimbursement, unsigned little endian, always zero |

Native SOL has no mint. A future token instruction must use a distinct discriminant and bind the full mint. Domain must differ across deployments and clusters, even when a program ID is reused. The client also pins the intended genesis hash. The deployment operator supplies a distinct random domain for each deployment and records it with the verified program artifact. The program accepts expiry at the current slot and at most 450 slots ahead.

Withdrawal and close wire data carry a one-byte instruction tag, the three consecutive u64 fields and the fixed 666-byte Falcon signature representation. Instruction accounts supply the recipient and vault, and the program reconstructs and verifies the full intent. Compute measurements and serialized packet measurements are tracked in [verification](verification.md).

## Metaplex Core collectibles (instruction 6)

- **Source reviewed:** `metaplex-foundation/mpl-core` at commit `0d53d79` (3 December 2026), Metaplex NFT Open Source License. Falqon does not include Core code; the vault program calls the deployed Core program (`CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d`) by CPI.
- **Instruction:** `TransferV1` (discriminator 14, `compression_proof = None`). Accounts: asset (w), collection (or Core as "none"), payer = relayer fee payer, authority = the vault PDA (signs via `invoke_signed`), new owner, system program and log wrapper passed as "none".
- **Intent (242 bytes):** the 178-byte base with instruction 6, asset type 2 and amount 1, followed by the asset address and the Core program ID. It binds domain, program, vault, recipient, asset, nonce, expiry and fee.
- **Program checks:** Falcon-512 signature; nonce and expiry; asset owned by Core, `AssetV1`, owner = vault; collection account equals the asset's collection (or "none"); fee ≤ 0.0001 SOL. After the CPI: the asset's owner must be the signed recipient and the vault's lamports must be unchanged; then the nonce advances and the fee is repaid.
- **Trust assumptions:** in the reviewed revision, `TransferV1` on an `AssetV1` performs no CPI to other programs (lifecycle hooks are validated by reading data), so the vault's signer privilege is not passed on. The Core program is upgradeable by Metaplex; a future Core change is outside Falqon's control.
- **Not supported for sending:** compressed Core assets, frozen assets, legacy Metaplex NFTs, programmable NFTs and compressed NFTs. They are listed in the Collectibles tab as view-only.
- **Measured** (local validator cloning mainnet Core, release binary): 1,043 B / ~212k CU (no collection), 1,075 B / ~205k CU (in a collection).
- **Tests** (`scripts/core-localnet.sh`, `tests/localnet-core.ts`): rejections for recipient swapped (Custom 2), signature reused for another asset (Custom 2), amount changed, fee raised (Custom 2), expired and wrong nonce (Custom 1), wrong collection account, fee payer moving the asset alone (Core error 26), asset not owned by the vault, replay of a completed transfer, and replay on another asset; two successful transfers with owner, fee and nonce checks.
- **Collectibles listing:** the Worker reads DAS `getAssetsByOwner` through the relay RPC (`/api/nfts`). Images go through `/api/nfts/image`: the relay RPC provider's image CDN only (`FALQON_IMAGE_CDN`, resized to 640 px), with a fallback to the original on an allowlist of NFT storage hosts, image types only, ≤ 2 MB.
