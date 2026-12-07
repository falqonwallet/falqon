import { Buffer } from "buffer";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import {
  CLOSE_VAULT, CORE_TRANSFER, decodeVault, encodeCoreIntent, encodeIntent, encodeTokenIntent, PROTOCOL_VERSION, WITHDRAW_TOKEN, VAULT_SEED, VAULT_SIZE, withdrawalFields, WITHDRAW_SOL,
  type VaultInstruction, type VaultVersion, type Withdrawal,
} from "./protocol.ts";
import { padSignature } from "../falcon/index.ts";

export const COMPUTE_LIMIT = 400_000;
export const PACKET_LIMIT = 1232;
export type Deployment = { rpc: string; genesis: string; program: string; domain: string };
export type Chain = Awaited<ReturnType<typeof openChain>>;

export async function openChain(config: Deployment, publicKey: Uint8Array<ArrayBuffer>) {
  const { rpc, genesis, domain } = config;
  if (!/^[\da-f]{64}$/i.test(domain) || /^0+$/.test(domain)) throw new Error("Set a nonzero deployment domain.");
  const deploymentDomain = Uint8Array.from(domain.match(/../g)!, (hex) => Number.parseInt(hex, 16));
  const program = new PublicKey(config.program);
  const connection = new Connection(rpc, "confirmed");
  if (await connection.getGenesisHash() !== genesis) throw new Error("RPC genesis hash does not match the configured network.");
  if (!(await connection.getAccountInfo(program))?.executable) throw new Error("Configured vault program is unavailable on this network.");
  const fingerprint = new Uint8Array(await crypto.subtle.digest("SHA-256", publicKey));
  const [vault] = PublicKey.findProgramAddressSync([VAULT_SEED, fingerprint], program);
  return { connection, program, vault, fingerprint, deploymentDomain, genesis };
}

export async function readVault(chain: Chain) {
  const account = await chain.connection.getAccountInfo(chain.vault);
  if (!account || (!account.executable && account.data.length === 0
      && (account.owner.equals(SystemProgram.programId) || account.owner.equals(chain.program)))) return null;
  if (!account.owner.equals(chain.program) || account.executable || !Number.isSafeInteger(account.lamports)) {
    throw new Error("Unexpected vault owner or balance.");
  }
  const state = decodeVault(account.data, chain.fingerprint, chain.deploymentDomain);
  const rent = BigInt(await chain.connection.getMinimumBalanceForRentExemption(VAULT_SIZE));
  const total = BigInt(account.lamports);
  return { ...state, total, balance: total > rent ? total - rent : 0n, rent };
}

export function initializeIx(chain: Chain, payer: PublicKey, publicKey: Uint8Array) {
  if (publicKey.length !== 897 || publicKey[0] !== 9) throw new Error("Invalid Falcon public key.");
  return new TransactionInstruction({
    programId: chain.program,
    keys: [
      { pubkey: payer, isWritable: true, isSigner: true },
      { pubkey: chain.vault, isWritable: true, isSigner: false },
      { pubkey: SystemProgram.programId, isWritable: false, isSigner: false },
    ],
    data: Buffer.concat([Buffer.from([0]), Buffer.from(publicKey)]),
  });
}

export function vaultIntent(chain: Chain, recipient: PublicKey, request: Withdrawal, version: VaultVersion, instruction: VaultInstruction) {
  return encodeIntent(request, chain.deploymentDomain, chain.program.toBytes(), chain.vault.toBytes(), recipient.toBytes(), version, instruction);
}

export function vaultActionIx(chain: Chain, recipient: PublicKey, request: Withdrawal, signature: Uint8Array, instruction: VaultInstruction, feePayer?: PublicKey) {
  if (chain.vault.equals(recipient)) throw new Error("Recipient must differ from the vault.");
  const reimbursed = (request.reimbursement ?? 0n) > 0n;
  if (reimbursed !== Boolean(feePayer)) throw new Error("A reimbursed action needs exactly one fee payer account.");
  return new TransactionInstruction({
    programId: chain.program,
    keys: [
      { pubkey: chain.vault, isWritable: true, isSigner: false },
      { pubkey: recipient, isWritable: true, isSigner: false },
      ...(feePayer ? [{ pubkey: feePayer, isWritable: true, isSigner: true }] : []),
    ],
    data: Buffer.concat([Buffer.from([instruction]), Buffer.from(withdrawalFields(request)), Buffer.from(padSignature(signature))]),
  });
}

export function withdrawalIntent(chain: Chain, recipient: PublicKey, request: Withdrawal, version: VaultVersion = PROTOCOL_VERSION) {
  return vaultIntent(chain, recipient, request, version, WITHDRAW_SOL);
}

export function withdrawIx(chain: Chain, recipient: PublicKey, request: Withdrawal, signature: Uint8Array, feePayer?: PublicKey) {
  return vaultActionIx(chain, recipient, request, signature, WITHDRAW_SOL, feePayer);
}

export function closeVaultIx(chain: Chain, recipient: PublicKey, request: Withdrawal, signature: Uint8Array, feePayer?: PublicKey) {
  return vaultActionIx(chain, recipient, request, signature, CLOSE_VAULT, feePayer);
}

export async function prepareTransaction(chain: Chain, payer: PublicKey, instruction: TransactionInstruction, budget = true) {
  const block = await chain.connection.getLatestBlockhash("confirmed");
  const transaction = new Transaction({ feePayer: payer, ...block });
  if (budget) transaction.add(ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_LIMIT }));
  transaction.add(instruction);
  const fee = await chain.connection.getFeeForMessage(transaction.compileMessage(), "confirmed");
  if (fee.value === null || !Number.isSafeInteger(fee.value)) throw new Error("The network could not quote a transaction fee.");
  return { transaction, block, fee: BigInt(fee.value) };
}

export async function submitTransaction(chain: Chain, prepared: Awaited<ReturnType<typeof prepareTransaction>>, seed: Uint8Array, onSubmitted: (signature: string) => void, assertActive: () => void = () => {}) {
  if (await chain.connection.getGenesisHash() !== chain.genesis) throw new Error("RPC network changed before submission.");
  assertActive();
  const payer = Keypair.fromSeed(seed);
  prepared.transaction.sign(payer);
  const bytes = prepared.transaction.serialize();
  if (bytes.length > PACKET_LIMIT) throw new Error("Legacy transaction is too large.");
  const signature = await chain.connection.sendRawTransaction(bytes, { maxRetries: 2, preflightCommitment: "confirmed" });
  onSubmitted(signature);
  const confirmation = await chain.connection.confirmTransaction({ ...prepared.block, signature }, "confirmed");
  if (confirmation.value.err) throw new Error("Transaction failed on-chain.");
  return { signature, bytes: bytes.length };
}

export async function airdropFeePayer(chain: Chain, payer: PublicKey) {
  if (await chain.connection.getGenesisHash() !== chain.genesis) throw new Error("RPC network changed before funding.");
  if (await chain.connection.getBalance(payer) >= 30_000_000) throw new Error("Fee payer already has at least 0.03 test SOL.");
  const signature = await chain.connection.requestAirdrop(payer, 30_000_000);
  for (let attempt = 0; attempt < 24; attempt++) {
    const { value: [status] } = await chain.connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
    if (status?.err) throw new Error("Airdrop transaction failed.");
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return signature;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("Airdrop confirmation timed out. Check the fee payer balance before retrying.");
}

// ---------------------------------------------------------------- SPL tokens

export const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const TOKEN_2022_PROGRAM = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
export const ASSOCIATED_TOKEN_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

export function associatedTokenAddress(owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey) {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ASSOCIATED_TOKEN_PROGRAM)[0];
}

/** Idempotent associated-token-account creation (works for off-curve owners such as the vault PDA). */
export function createAssociatedTokenIx(payer: PublicKey, owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey) {
  return new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM,
    keys: [
      { pubkey: payer, isWritable: true, isSigner: true },
      { pubkey: associatedTokenAddress(owner, mint, tokenProgram), isWritable: true, isSigner: false },
      { pubkey: owner, isWritable: false, isSigner: false },
      { pubkey: mint, isWritable: false, isSigner: false },
      { pubkey: SystemProgram.programId, isWritable: false, isSigner: false },
      { pubkey: tokenProgram, isWritable: false, isSigner: false },
    ],
    data: Buffer.from([1]),
  });
}

export function tokenIntent(chain: Chain, recipient: PublicKey, mint: PublicKey, tokenProgram: PublicKey, request: Withdrawal) {
  return encodeTokenIntent(request, chain.deploymentDomain, chain.program.toBytes(), chain.vault.toBytes(), recipient.toBytes(), mint.toBytes(), tokenProgram.toBytes());
}

export function withdrawTokenIx(chain: Chain, recipient: PublicKey, mint: PublicKey, tokenProgram: PublicKey, request: Withdrawal, signature: Uint8Array, feePayer: PublicKey) {
  if (chain.vault.equals(recipient)) throw new Error("Recipient must differ from the vault.");
  if ((request.reimbursement ?? 0n) <= 0n) throw new Error("Token transfers repay the fee payer.");
  return new TransactionInstruction({
    programId: chain.program,
    keys: [
      { pubkey: chain.vault, isWritable: true, isSigner: false },
      { pubkey: associatedTokenAddress(chain.vault, mint, tokenProgram), isWritable: true, isSigner: false },
      { pubkey: mint, isWritable: false, isSigner: false },
      { pubkey: associatedTokenAddress(recipient, mint, tokenProgram), isWritable: true, isSigner: false },
      { pubkey: recipient, isWritable: false, isSigner: false },
      { pubkey: tokenProgram, isWritable: false, isSigner: false },
      { pubkey: feePayer, isWritable: true, isSigner: true },
    ],
    data: Buffer.concat([Buffer.from([WITHDRAW_TOKEN]), Buffer.from(withdrawalFields(request)), Buffer.from(padSignature(signature))]),
  });
}

// ---------------------------------------------------------------- Metaplex Core assets (instruction 6)

export const MPL_CORE = new PublicKey("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");

export function coreIntent(chain: Chain, recipient: PublicKey, asset: PublicKey, request: Withdrawal) {
  return encodeCoreIntent(request, chain.deploymentDomain, chain.program.toBytes(), chain.vault.toBytes(), recipient.toBytes(), asset.toBytes(), MPL_CORE.toBytes());
}

/** `collection` is the asset's collection, or null when it has none (the Core program then stands in for "none"). */
export function coreTransferIx(chain: Chain, recipient: PublicKey, asset: PublicKey, collection: PublicKey | null, request: Withdrawal, signature: Uint8Array, feePayer: PublicKey) {
  if (chain.vault.equals(recipient)) throw new Error("Recipient must differ from the vault.");
  if ((request.reimbursement ?? 0n) <= 0n) throw new Error("Core transfers repay the fee payer.");
  return new TransactionInstruction({
    programId: chain.program,
    keys: [
      { pubkey: chain.vault, isWritable: true, isSigner: false },
      { pubkey: asset, isWritable: true, isSigner: false },
      { pubkey: collection ?? MPL_CORE, isWritable: false, isSigner: false },
      { pubkey: recipient, isWritable: false, isSigner: false },
      { pubkey: feePayer, isWritable: true, isSigner: true },
      { pubkey: MPL_CORE, isWritable: false, isSigner: false },
    ],
    data: Buffer.concat([Buffer.from([CORE_TRANSFER]), Buffer.from(withdrawalFields(request)), Buffer.from(padSignature(signature))]),
  });
}

/** Owner and collection of a Core AssetV1 account (null if the data is not an AssetV1). */
export function decodeCoreAsset(data: Uint8Array) {
  if (data.length < 34 || data[0] !== 1) return null;
  const owner = new PublicKey(data.subarray(1, 33));
  const collection = data[33] === 2 && data.length >= 66 ? new PublicKey(data.subarray(34, 66)) : null;
  return { owner, collection };
}
