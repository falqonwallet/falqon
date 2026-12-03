# Deployment and provenance

## Cloudflare Worker

The intended public hostname is `falqonwallet.com`. Custom-domain routing, DNS and TLS are pending deployment.

Build with `pnpm build`, then test `pnpm test:worker` and `pnpm start`. The Vite plugin emits `dist/falqon/wrangler.json` plus assets under `dist/client`. With explicit publishing authorisation and an approved Cloudflare account:

```bash
pnpm run deploy
```

For a devnet wallet build, set the public variables from `.env.example` before building and include the reviewed WASM artifact. Confirm HTTPS, CSP, correct `application/wasm` delivery, forbidden third-party scripts and RPC/WS connectivity. Use the default disabled build until those checks and the devnet flow pass. Deploy the wallet on a dedicated origin before introducing third-party marketing integrations.

## Solana devnet

After local SBF and browser tests pass, validate the devnet-target SBPFv3 artifact on a compatible Agave validator. Use a dedicated devnet test fee payer and a unique program keypair and domain. Verify the target cluster, fee payer and upgrade authority with the operator. The commands below require explicit authorisation to deploy and pay devnet fees.

```bash
RPC=https://api.devnet.solana.com
solana genesis-hash --url "$RPC"
export FALQON_DEPLOYMENT_DOMAIN="$(openssl rand -hex 32)"
pnpm run build:vault
solana program deploy --url "$RPC" --keypair <devnet-fee-payer> \
  --upgrade-authority <devnet-upgrade-authority> --program-id <devnet-program-keypair> \
  programs/falqon-vault/target/deploy/falqon_vault.so
solana program show --url "$RPC" <devnet-program-id>
solana program dump --url "$RPC" <devnet-program-id> /tmp/falqon-program-onchain.so
shasum -a 256 programs/falqon-vault/target/deploy/falqon_vault.so /tmp/falqon-program-onchain.so
```

Record the deployment domain securely as public deployment metadata and reuse it for that program. Treat changes that invalidate vault state as migrations. A loader may pad its program data; a raw dump hash and a local ELF hash can differ due to padding. Use a pinned build and [Solana's verifiable build workflow](https://solana.com/developers/guides/advanced/verified-builds) to check the program bytes before claiming source verification.

Release evidence should contain a public commit SHA, dependency lockfiles, Node, pnpm, Emscripten, SBF toolchain, program and deployment identifiers, upgrade authority, WASM and program build hashes, and verifiable-build output. Capture confirmed initialization, deposit and withdrawal signatures, before/after balances, transaction byte lengths and `meta.computeUnitsConsumed` from the same deployment. Update the site after the values are verified.

A devnet deployment exists: program `6fE3XbNh2UxZxv8wP91faEsHSm535pDRAizVCBMq26Vp`, upgrade authority `BcPqEPYNnxZ5nY55MT7rovGmc29Lb8bwUC2UrpjvYbaJ`. Evidence is in [verification](verification.md#devnet-deployment-4-december-2026). Build and deploy with Agave 4.1.x (`--arch v3`); the 2.3.x toolchain cannot target the current clusters. No public source revision or mainnet deployment exists yet.

## Mainnet exit and program retirement

The Solana loader can return the program's own rent deposit when an upgradeable program is closed. Falqon vault PDAs hold user funds and their own rent reserves separately. Closing the program can permanently strand those balances. The current source adds a Falcon-authorized vault close. Its balance and rent recovery have not been verified on a running validator. [Solana program closure](https://solana.com/developers/docs/programs/deploying#close-your-program)

Before mainnet, independently review the Falcon-authorized exit and prove full rent recovery, recovery after an interrupted migration and replay rejection across recreated vaults. Keep the exit usable independently of the marketing site and its original fee payer. The first deployment can use a single offline-controlled upgrade authority. That authority can replace program code and is a custody trust assumption. The vault instructions provide no authority-only withdrawal or close path.

If retiring a deployment:

1. Announce the retirement and publish instructions for withdrawals and migration. Stop promoting new deposits and hide receive addresses in the UI. Direct transfers to existing vault addresses remain possible.
2. Keep the program and a usable exit client available while users withdraw or migrate. Preserve deployment metadata, client code, and wallet backup compatibility.
3. Inventory the old deployment's vault PDAs and reconcile on-chain balances, rent reserves and any supported token accounts. Rehearse the inventory and retirement workflow on devnet.
4. Close the Solana program only after a final independent balance check confirms that no user assets or vault rent reserves remain. If users still have funds at the old deployment, keep its exit path operational.


## Read-only mainnet budget

Use an Agave validator and cargo-build-sbf that support SBPFv3, and build the exact artifact intended for release. The build script requires the target deployment's nonzero domain. Generate a domain for a new deployment and preserve it across upgrades of that deployment.

```bash
pnpm run build:vault
pnpm run budget:mainnet
```

The estimator accepts the artifact path as its first argument. Set `FALQON_MAINNET_RPC_URL` in the local process environment to use a private read-only RPC. Keep it out of source, browser variables and shell history. The estimator verifies the mainnet genesis hash and queries rent for the 36-byte Program account, ELF plus 45-byte ProgramData metadata, ELF plus 37-byte temporary Buffer metadata, and 1,104-byte user vault. It assumes ProgramData allocation equal to the ELF length. The funding estimate adds the persistent rent and a temporary buffer deposit. It reserves at least the ProgramData rent for the buffer, as [Agave CLI 2.3.10](https://github.com/anza-xyz/agave/blob/v2.3.10/cli/src/program.rs) funds its initial deploy buffer that way. Transaction fees, priority fees and retries are separate. The script never signs or sends transactions.

On 4 December 2026, a 173,280-byte SBPFv3 build was measured against finalized rent values from the public mainnet RPC. Program and ProgramData rent totalled 0.88197436 SOL, temporary buffer minimum rent was 0.88110060 SOL, and the conservative funding estimate was **1.76311560 SOL before fees**. Rent for a user vault was 0.00625856 SOL. After the legacy v1 removal, the 173,072-byte rebuild re-queried at 0.88091772 SOL program rent, a 0.88004396 SOL buffer and **1.76100232 SOL** envelope. The SBPFv3 build cannot run on mainnet (feature inactive). The release now targets `--arch v2`: 180,624 bytes, program rent 0.91928188 SOL, **envelope 1.83773064 SOL before fees**. Re-query with the intended release artifact before deployment. [Build and test results](verification.md#sbf-build-and-live-rent)
