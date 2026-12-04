# Internal program review: falqon-vault

**Date:** 4 December 2026. **Scope:** `programs/falqon-vault/src/lib.rs`, `src/protocol.rs`, `build.rs`, `Cargo.toml` at the time of review (vault format v2 with Falcon-authorized close).
**Status:** This is an internal code review by the development assistant, **not an independent security audit**. Don't present it as one.

**Method:** manual line-by-line review of every instruction path, plus the existing protocol tests (`pnpm test:rust`: 3 passed). The program itself has never run on a validator, so nothing below was confirmed by execution.

## Summary

No exploitable logic bug was found in the instruction handlers. Account validation, PDA binding, intent binding, nonce/generation replay protection, expiry and lamport accounting are sound as written. The main risks lie outside the handler logic:

- the Ed25519 upgrade authority
- an unaudited Falcon verifier dependency
- the program never having run, so compute and stack use are unmeasured

| # | Severity | Finding |
|---|---|---|
| 1 | Critical (trust) | A single Ed25519 upgrade authority can replace the program and drain every vault |
| 2 | High | On-chain Falcon-512 verifier (`solana-falcon512 0.1.2`) is unaudited and untested here |
| 3 | High | Program never executed: no runtime tests, compute and stack unmeasured (**resolved on local validator**) |
| 4 | Medium | Program ID / deployment domain reuse across clusters is not prevented |
| 5 | Low | Legacy v1 (`FALQON01`) code path is dead code before first deployment (**fixed**) |
| 6 | Low | Withdrawals below rent-exempt minimum to a new address fail |
| 8 | Critical (deploy) | Local Agave 2.3.10 toolchain/validator did not match the clusters (Agave 4.1.1) (**fixed: toolchain 4.1.1, SBPFv3, deployed to devnet**) |
| 7 | Info | 2^24 withdrawals per vault generation; `find_program_address` cost |

## Findings

### 1. Upgrade authority can bypass Falcon (Critical, trust model)
The program is upgradeable by one Ed25519 key. Whoever holds it can deploy code that moves every vault's lamports with no Falcon signature. That includes a thief, and a future quantum attacker who recovers the key from its public key. This contradicts the product promise unless it is disclosed and mitigated.

**Recommendation:**
- Use a multisig upgrade authority with a public timelock (e.g. Squads), held on hardware keys.
- Publish the authority address.
- After independent review and a stable release, set the program immutable (`solana program set-upgrade-authority --final`).

Note that immutability also removes the ability to fix bugs and to close the program.

### 2. Verifier dependency is unaudited (High)
All authorization rests on `Falcon512Signature::verify_with_prepared` from `solana-falcon512 = 0.1.2` (Blueshift). Its correctness, including the norm bound, header byte, compressed decoding and padding, decides whether forged signatures are rejected.

**Recommendation:** pin the crate source hash and review its diff. Add known-answer tests from the Falcon reference / PQClean vectors run through the program. Add negative tests:
- wrong header byte
- non-zero padding
- truncated or oversized compressed `s2`
- coefficients out of range
- a norm just above ⌊β²⌋ = 34,034,726
- a signature over a different intent

Falcon signatures are non-unique (random salt). That is harmless here because replay protection is nonce-based, not signature-based.

### 3. Never executed; compute and stack unmeasured (High, liveness)
There are no program-level tests (LiteSVM / Mollusk / validator), and `tests/localnet.ts` has never run. If Falcon verification exceeds the requested 400,000 CU, the 1.4M CU transaction maximum, or the 4 KB SBF stack frame, **every withdrawal and close fails**. Both need verification, so all funds would be stuck until the program is upgraded.

**Recommendation:** before any deposit on any cluster, run a full suite on a local validator or LiteSVM. Cover:
- init, deposit, withdraw and close
- a tampered field for each of the 13 intent fields
- replay of a consumed nonce
- replay across close → reinitialize
- wrong vault, recipient and domain
- fee payer attempting to move funds

Record consumed CU and confirm the stack stays below its limits.

**Status (4 December 2026):** the full flow ran on a local Agave 4.1.1 validator and on devnet (`docs/verification.md`, "Local validator run"). Withdraw and close consume about 207k CU, and the program executed without stack faults. This was one run on one validator version. Repeat it on devnet with the release build.

### 4. Cross-cluster reuse (Medium)
Replay across networks is prevented by the 32-byte deployment domain, the program ID and the client's genesis pin. But if the same program keypair (`target/deploy/falqon_vault-keypair.json`) and the same domain were reused for devnet and mainnet, vault addresses would coincide. The only remaining protection would then be differing nonce generations. `build.rs` requires a non-zero domain but cannot enforce uniqueness.

**Recommendation:** for mainnet, generate a fresh program keypair and a fresh random domain. Have the deploy script refuse a domain or program ID recorded for another cluster.

### 5. Legacy v1 path is dead code (Low)
`LEGACY_MAGIC` / `VaultVersion::Legacy` support an on-chain v1 format that was never deployed. The new program cannot create such accounts, so the path is unreachable. It still carries different rules (unbounded nonce, close at any slot).

**Recommendation:** remove it before the first deployment to shrink the attack surface and the binary.

**Status: fixed (4 December 2026).** The `FALQON01` / `VaultVersion` path was removed from the program, SDK and tests. The protocol version is now a single constant (`PROTOCOL_VERSION = 2`). The SDK rejects `FALQON01` accounts. The withdraw golden vector moved to `tests/fixtures/withdrawal-v2.hex`, which differs from the old vector only in the version byte.

### 6. Small withdrawals to new accounts (Low, UX)
Crediting a brand-new system account with less than the rent-exempt minimum (~0.00089 SOL) fails at the runtime rent check.

**Recommendation:** have the client warn when the recipient account is empty and the amount is below the minimum.

### 8. Toolchain mismatch with the clusters (Critical, deploy; fixed)
The local CLI, validator and `cargo-build-sbf` were Agave 2.3.10, while devnet runs Agave 4.1.1. The old CLI did not recognize the current SBPFv3 feature (`5cC3foj77CWun58pC51ebHFUWavHWKarWyR5UUik7dnC`), and the old validator could not execute v3 programs. Meanwhile, devnet already rejects v0–v2 deployments (SIMD-0500). After the owner installed Agave 4.1.1:
- the v3 artifact passed on a local 4.1.1 validator
- it deployed to devnet
- it passed the full integration suite there (`docs/verification.md`, "Devnet deployment")

Always build, test and deploy with the Agave version the target cluster runs, and re-check `solana feature status` before mainnet.

### 7. Informational
- Each generation allows 2^24 withdrawals. After that, `next_nonce` fails and only close works.
- `find_program_address` runs on every withdrawal. Storing the bump in vault data would save compute.
- Errors use generic `InvalidArgument` / `Custom(n)` codes. Named errors would help clients and explorers.

## Verified properties (by reading, not execution)

- **Account checks:** exact account counts. Vault must be program-owned, writable, the correct PDA (re-derived from the stored key fingerprint), the correct length, correct magic and the program's domain. Recipient must be writable, non-executable and different from the vault.
- **Key binding:** the address commits to SHA-256 of the 897-byte public key. Initialization is permissionless but can only bind the key the address commits to.
- **Intent binding:** domain tag, version, instruction (withdraw vs close), deployment domain, program ID, vault, recipient, asset, amount, nonce, expiry, fee mode and reimbursement. It is rebuilt on-chain, never taken from the client.
- **Replay:** the nonce must equal the stored nonce and increments in the same instruction as the transfer. Close is allowed only in a later slot than initialization. A reinitialized vault starts a new generation at `slot × 2^24`, above every nonce of the previous generation.
- **Accounting:** checked arithmetic. Withdrawals keep the rent reserve. Close moves the full balance, and the signed amount is a minimum. Total lamports are conserved.
- **No bypass:** no admin, delegate or fee-payer path moves vault funds. The fee payer can only rebroadcast an already-signed intent.
- **Build safety:** an all-zero domain is rejected at build (SBF) and at runtime.

## Program closure and user funds

Closing the program (`solana program close`) returns the program-data rent to the authority. On Solana, only an account's owner program can debit it. Once the Falqon program is closed, **no one can move SOL out of any remaining vault**, permanently. An "admin sweep" would be an Ed25519 bypass of Falcon authorization, which this design forbids.

The only safe retirement path:
1. Announce a sunset.
2. Let users exit with the Falcon-authorized close.
3. Keep the program alive while any vault holds funds.

A deployed, rent-exempt program costs nothing to keep running.


## Addendum: SPL token support (4 December 2026, internal review, not an audit)

New instruction `WITHDRAW_TOKEN` (3). Accounts: vault, vault ATA, mint, recipient ATA, recipient, token program, fee payer (signer).

**What is enforced:**
- **Token programs:** Token or Token-2022 only; the mint must be owned by that program.
- **Canonical accounts:** the source must be the canonical ATA of the vault and the destination the canonical ATA of the recipient. Both must hold this mint and be owned by the expected owners.
- **Intent:** a 242-byte token intent = the 178-byte base (instruction 3, asset type 1) + mint + token program, so a signature cannot be reused for another mint, another token program, or SOL. A cross-language vector lives in `tests/fixtures/token-withdrawal-v2.hex`.
- **Shared nonce:** the same vault nonce as SOL.
- **Transfer:** `transfer_checked` CPI signed by the vault PDA, then the nonce write and the reimbursement.
- **Reimbursement:** mandatory, capped at 2,500,000 lamports (it covers a recipient ATA the relayer creates in the same transaction). SOL withdrawals and closes keep the separate 100,000-lamport cap, enforced in the program.
- **Fail-safe mints:** mints with transfer hooks fail safely (extra accounts are not supplied).

**Verified:**
- `tests/localnet-token.ts` passes locally and on devnet for Token-2022 and Token. It rejects an altered amount, another mint, a SOL signature replayed as token, a wrong key, a non-canonical destination, the fee payer moving tokens directly, the SOL path using the token cap, and a replay.
- Transaction: 1,108 bytes; ~202–222k CU.
- Devnet UI E2E: a token send that creates the recipient account; incoming and outgoing token activity is shown.

**Residual risk:** the relayer quotes ATA rent for 165 B (Token) or 170 B (Token-2022) accounts. If a mint requires larger accounts, the relayer is under-reimbursed; users are never overcharged beyond the quoted, signed amount.
