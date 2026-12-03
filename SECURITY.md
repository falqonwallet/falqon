# Security

## Status

The Falqon Vault program is deployed on Solana mainnet at `sTUK4siXB7PtU3vw3qXVXhukiEPLNxKteocyj6e71W1`. It has **not had an independent security audit**. The program is upgradeable, and a single upgrade authority (`BcPqEPYNnxZ5nY55MT7rovGmc29Lb8bwUC2UrpjvYbaJ`) can replace its code. Hold only amounts you can afford to lose.

Read the [threat model](docs/threat-model.md), the [internal review](docs/internal-review.md) and the [verification record](docs/verification.md) before relying on Falqon.

## Reporting a vulnerability

Report privately through **Security → Report a vulnerability** on [github.com/falqonwallet/falqon](https://github.com/falqonwallet/falqon/security/advisories/new). Include the affected revision, network, transaction signatures if any, and reproduction steps.

Please do not open public issues for vulnerabilities, and never include private keys, wallet backups, passwords or real account data in a report.

## Scope

- the on-chain program (`programs/falqon-vault`)
- the Falcon-512 browser signer and encrypted backup (`packages/falcon`)
- the client SDK (`packages/sdk`)
- the wallet web app
- the fee relayer and RPC proxy (`worker/`)
