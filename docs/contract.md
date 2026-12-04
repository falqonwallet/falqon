# Falqon contracts and addresses

The public registry of every on-chain program and account Falqon operates, together with the authorities that can change them. All addresses are Solana base58 public keys. Before relying on an address, check it against the explorer links. This file never contains private keys or RPC credentials.

*Last updated: 5 December 2026.*

## Summary

| Program | Network | Program ID | Status |
|---|---|---|---|
| Falqon Vault | Mainnet | `sTUK4siXB7PtU3vw3qXVXhukiEPLNxKteocyj6e71W1` | Live, verified build |
| Falqon Vault | Devnet | `6fE3XbNh2UxZxv8wP91faEsHSm535pDRAizVCBMq26Vp` | Live (testing) |
| FALQ Staking | Devnet | `DPcKnMy2uriw7WxxiMBP2CrSqG83BSX99LkVv44UPLuh` | Live (testing, test mint) |
| FALQ Staking | Mainnet | `5hcbgEJfnXj3uMLUnyiLC5Qr349b6YvxF6hkjvdVRkCG` | Live |

---

## 1. Falqon Vault (Falcon-512 smart wallet)

This is the smart-wallet program. Each user owns a program-derived vault, and funds leave it only with a Falcon-512 signature. Its source is in `programs/falqon-vault/`. The design is described in [architecture.md](architecture.md) and [threat-model.md](threat-model.md).

### Mainnet

| Item | Value |
|---|---|
| Program ID | `sTUK4siXB7PtU3vw3qXVXhukiEPLNxKteocyj6e71W1` |
| ProgramData | `GCdtasKDkrZWcDiHzncCsJQoMzCes4k3iBTVThcCU8RB` |
| Upgrade authority | `BcPqEPYNnxZ5nY55MT7rovGmc29Lb8bwUC2UrpjvYbaJ` (single Ed25519 key; see *Trust assumptions*) |
| Relayer fee payer | `3JGorp5hRcDPfCcHKCxBCKG82Pew3QhkGsfAh8W36Kmj` (pays network fees; has no authority over vaults) |
| Deployment domain | `094ae66af0ac3d2aac0d00383b9ddcb8571409f33bd056fd90eaac9aa2e0a11f` (`programs/falqon-vault/deployments/mainnet.hex`) |
| Executable hash | `23157b682c2e2c4c682744e68826fa9dafbaee471cb4657fe34097499525803e` |
| Verified source | [github.com/falqonwallet/falqon @ 2cda883](https://github.com/falqonwallet/falqon/tree/2cda883b12b90e2da2de4181f95c92c92e111c9e), OtterSec verified ([status](https://verify.osec.io/status/sTUK4siXB7PtU3vw3qXVXhukiEPLNxKteocyj6e71W1)) |
| Program data length | 194,488 bytes, SBPFv3, built with `solanafoundation/solana-verifiable-build:4.1.1` |
| Last upgrade | Slot 477394958, tx `5FnYeuivYwFdNy9X5m4km4qHmSf1URnv7feVVj9uFA2tWGJhv2hCBKmCWpUjn7FNUAWQ9rGKExBGbaVxp8WC9yfx` (adds SPL token support) |
| Explorer | [Solscan](https://solscan.io/account/sTUK4siXB7PtU3vw3qXVXhukiEPLNxKteocyj6e71W1) |
| security.txt | Embedded. Contact: [GitHub security advisories](https://github.com/falqonwallet/falqon/security/advisories/new). Policy: [SECURITY.md](../SECURITY.md). |

### Devnet

| Item | Value |
|---|---|
| Program ID | `6fE3XbNh2UxZxv8wP91faEsHSm535pDRAizVCBMq26Vp` |
| ProgramData | `7jhCykKLZiHa3WxZVKBfWKvicW8tdLZgewMMP31eR47F` |
| Upgrade authority | `BcPqEPYNnxZ5nY55MT7rovGmc29Lb8bwUC2UrpjvYbaJ` |
| Relayer fee payer | `5YP1JdychSMdcsyaREyTqfaDNVdHNc877aM5qcZY2x5x` |
| Deployment domain | `56275c6bd726989dcf983765e3fff1b4e9ec6870a312d39de6bd391166edb362` |
| Program data length | 185,040 bytes (same source as the mainnet token release) |
| Explorer | [Solscan (devnet)](https://solscan.io/account/6fE3XbNh2UxZxv8wP91faEsHSm535pDRAizVCBMq26Vp?cluster=devnet) |

Mainnet and devnet use different deployment domains, so a signature made for one network is rejected on the other.

### Vault account

| Item | Value |
|---|---|
| PDA seeds | `["falqon-v1", SHA-256(falcon_public_key)]` under the program ID |
| Account size | 1,104 bytes. Magic `FALQON02` (0..8), nonce u64 LE (8..16), key fingerprint (16..48), deployment domain (48..80), Falcon-512 public key (897 bytes) |
| Owner | The vault program. There is no Ed25519 owner, delegate, admin or recovery key. |
| Token custody | Canonical associated token accounts owned by the vault PDA (Token and Token-2022) |
| Nonce | Starts at `slot × 2^24` on initialization and increases by one per authorized action. Old signatures cannot be replayed after a close and reopen. |

### Instructions (protocol version 2)

| Tag | Instruction | Authorization | Signed intent |
|---|---|---|---|
| 0 | Initialize vault | None. Binds the vault to the Falcon public key in its seeds. | — |
| 1 | Withdraw SOL | Falcon-512 signature | 178 bytes |
| 2 | Close vault (send all SOL) | Falcon-512 signature | 178 bytes |
| 3 | Withdraw SPL token (Token / Token-2022) | Falcon-512 signature | 242 bytes (base intent + mint + token program) |

Every intent binds:
- the domain separator, protocol version and deployment domain;
- the program ID, vault and instruction;
- the asset (and mint and token program for tokens);
- the recipient, amount, nonce, expiry slot and fee reimbursement.

Golden vectors are in `tests/fixtures/*.hex`.

### Fee reimbursement caps (enforced by the program)

| Path | Cap |
|---|---|
| SOL withdraw / close | 100,000 lamports |
| Token withdraw | 2,500,000 lamports (covers the recipient token-account rent the relayer may create) |

The reimbursement is part of the signed intent. The relayer cannot raise it.

### Measured cost (mainnet)

| Action | Transaction size | Compute units |
|---|---|---|
| Initialize | ~1,175 B | ~65k |
| Withdraw SOL / close | ~975 B | ~185k–207k |
| Withdraw token | ~1,108 B | ~196k–222k |

### Trust assumptions

- **Upgrade authority.** The program is upgradeable by a single Ed25519 key (`BcPq…YbaJ`). Whoever controls that key can replace the program, which would bypass Falcon-512 authorization. This is the largest trust assumption. The planned mitigation is a hardware or multisig authority, followed by immutability after an independent audit.
- **No independent audit.** An internal review is in [internal-review.md](internal-review.md). It is not an audit.
- **Relayer.** The relayer only pays fees. It cannot move vault funds, and it is reimbursed only the amount the user signed.

---

## 2. Tokens

| Token | Mint | Program | Decimals |
|---|---|---|---|
| FALQ (Falqon) | `Fp2Gh2eG6LzEdmVUhdi9abSSmW3tfMmtgJmJgcj2pump` | Token-2022 (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`) | 6 |

The main FALQ market is the PumpSwap pool `CSMnxon8fnnMfE28ZLiUyeRPkwBb4xVurmktWwiNn5DD`, used by the site for price display.

The Falqon Vault program treats FALQ like any other SPL token, with no special permissions. The wallet product works independently of the token.

---

## 3. FALQ Staking

A separate program with no access to Falqon vaults. Users connect any Solana wallet (Reown/WalletConnect) at stake.falqonwallet.com. Its source is not published.

### Devnet (testing)

| Item | Value |
|---|---|
| Program ID | `DPcKnMy2uriw7WxxiMBP2CrSqG83BSX99LkVv44UPLuh` |
| ProgramData | `AW2xu1YU55CEC9iYFeArQdPNQ8ZEotJZj5dsJDqKVskq` |
| Upgrade authority and admin | `BcPqEPYNnxZ5nY55MT7rovGmc29Lb8bwUC2UrpjvYbaJ` |
| Config PDA | `5LELitjTTEpZ8M7Rg3jBs3E251eaXK4PpTJQk4F3nLXS` |
| Escrow authority / principal ATA | `E9Vk7gzMbdPxzDB2iHQNjpoLAZK6485nFpRTnyrUQqNG` / `4Bs2YScWNB2sw1ATsSN95muTN7hU4ysPBq7vD29aGQ3s` |
| Pool authority / reward ATA | `EDvfRZdZ5iA3rFd2EU31rCzSEQTuhJy38z8zYR2fbMEw` / `J6N8Rk47C5QQVZ6Emq7GxyYSGQrvtgnAT1Z9iXj2W9cu` |
| Staked mint | `HWjT6NKKcr5boGgpjU2y4bqoFZSZgj7A2nsCyNynShBn` (devnet **test** token, Token-2022, 6 decimals; not FALQ) |
| Settings | lock 300 s (devnet only), 3,000 per 1,000,000, min 100,000, max 1,000,000 per wallet |
| Deploy tx | `3Vrtx5hUc3cesKyUjcvmiMCD4sGSby5z5ofNs58jbaVVdwmG4xiUf4cnadPiMbhNnrJtRXmvLZN22jVgvK2axykY` |
| Initialize tx | `3zjrf8Wrb94cyGfdS8Nv1gcpJ725LSM7andJ6fdm1KQGkCNcVa3pgixPhsKkPQcnE2BZHvWrn5RCoq5MD3YJ3kD4` |

### Mainnet

| Item | Value |
|---|---|
| Program ID | `5hcbgEJfnXj3uMLUnyiLC5Qr349b6YvxF6hkjvdVRkCG` |
| ProgramData | `HWKTrhs125rTp66QUZUaf5NeRfsawY6BiSdJGnpeDazo` |
| Upgrade authority and admin | `BcPqEPYNnxZ5nY55MT7rovGmc29Lb8bwUC2UrpjvYbaJ` |
| Config PDA | `BAX8Aw3AJTBmHr6gK5aworKrqThchNpMH9UXvdX2r4C2` |
| Escrow authority / principal ATA | `23fgZUdKWnBSHLNbQddRWXPHvbmHm7y7ZR4v7BxfEp82` / `BkXjanxjmDHaRPFCoYWPRpvuUzF1VgasK6KgT8bfnqT9` |
| **Reward pool authority (send FALQ here to top up)** / pool ATA | `9xBp9ywCLF6p723QU7ktWkaF9vQaXyN5yKwTapeRWmj` / `4Wuu9ctAtCXW3WBgKynFSMBpHTByjLJjZmwzEecd9gNr` |
| Staked mint | FALQ `Fp2Gh2eG6LzEdmVUhdi9abSSmW3tfMmtgJmJgcj2pump` (Token-2022) |
| Settings | lock 5 days (432,000 s), 3,000 FALQ per 1,000,000 FALQ, min 100,000, max 1,000,000 per wallet |
| Executable hash | `66d2e7322301a0ebfac279a4cb6f6a60686abbfd2da3e52304ccd358b9b133d9` (reproducible build, `solanafoundation/solana-verifiable-build:4.1.1`, 121,080 B; source not public) |
| Deploy tx | `4p4LD2C8x71kb4MzntPGSoheTbBbJjmYvg9kWLtg52egJBDyfDsqicqthvgAsZNRP1pEUQpMtCPxLDPTe8ep5f8n` |
| Initialize tx | `qn9FevUnhbQRfywvsWn2eueexSxgrCLF86WcVGu6NcEstvFAjBZBWxNPZ2QyuVaGoy8TkqyeENfDPJ1t9cEmRjP` |
| Explorer | [Solscan](https://solscan.io/account/5hcbgEJfnXj3uMLUnyiLC5Qr349b6YvxF6hkjvdVRkCG) |

---

## Changing this file

Update it on every deploy, upgrade, authority change or new program, and keep each address checkable on an explorer. Record executable hashes from `solana-verify get-program-hash`.
