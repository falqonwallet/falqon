// Falcon-authorized Metaplex Core transfer (vault instruction 6) on a local validator that clones the real Core
// program from mainnet. Mints Core assets to a vault, moves them with Falcon-512 signatures, and checks that
// tampered, replayed, expired, substituted and fee-payer-only attempts are all rejected.
// Env: CORE_PROGRAM_ID, CORE_DOMAIN (hex, the domain the vault program was built with), CORE_RPC (default localhost).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { falconFromBytes, padSignature } from "../packages/falcon/index.ts";
import { coreIntent, coreTransferIx, decodeCoreAsset, initializeIx, MPL_CORE, openChain, readVault } from "../packages/sdk/client.ts";
import type { Withdrawal } from "../packages/sdk/protocol.ts";

const rpc = process.env.CORE_RPC || "http://127.0.0.1:8899";
const c = new Connection(rpc, "confirmed");
const program = new PublicKey(process.env.CORE_PROGRAM_ID ?? "");
const domainHex = process.env.CORE_DOMAIN ?? "";
const FEE = 10_000n;

const str = (s: string) => { const b = Buffer.from(s); const n = Buffer.alloc(4); n.writeUInt32LE(b.length); return Buffer.concat([n, b]); };
const meta = (pubkey: PublicKey, isSigner = false, isWritable = false) => ({ pubkey, isSigner, isWritable });
/** Core CreateV1 (0): asset, collection?, authority?, payer, owner?, update_authority?, system, log_wrapper?. */
const createAsset = (asset: PublicKey, payer: PublicKey, owner: PublicKey, collection: PublicKey | null, name: string) => new TransactionInstruction({
  programId: MPL_CORE,
  keys: [meta(asset, true, true), meta(collection ?? MPL_CORE, false, Boolean(collection)), meta(collection ? payer : MPL_CORE, Boolean(collection)),
    meta(payer, true, true), meta(owner), meta(MPL_CORE), meta(SystemProgram.programId), meta(MPL_CORE)],
  data: Buffer.concat([Buffer.from([0, 0]), str(name), str("https://falqonwallet.com/nft/test.json"), Buffer.from([0])]),
});
/** Core CreateCollectionV1 (1): collection, update_authority?, payer, system. */
const createCollection = (collection: PublicKey, payer: PublicKey) => new TransactionInstruction({
  programId: MPL_CORE,
  keys: [meta(collection, true, true), meta(MPL_CORE), meta(payer, true, true), meta(SystemProgram.programId)],
  data: Buffer.concat([Buffer.from([1]), str("Falqon Test"), str("https://falqonwallet.com/nft/collection.json"), Buffer.from([0])]),
});
/** Core TransferV1 (14) signed directly by someone other than the vault. */
const coreTransfer = (asset: PublicKey, collection: PublicKey | null, payer: PublicKey, authority: PublicKey, to: PublicKey) => new TransactionInstruction({
  programId: MPL_CORE,
  keys: [meta(asset, false, true), meta(collection ?? MPL_CORE), meta(payer, true, true), meta(authority, true), meta(to), meta(MPL_CORE), meta(MPL_CORE)],
  data: Buffer.from([14, 0]),
});

const relayer = Keypair.generate();
await c.confirmTransaction(await c.requestAirdrop(relayer.publicKey, 5e9), "confirmed");
async function send(instructions: TransactionInstruction[], signers: Keypair[] = []) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...instructions);
  const sig = await c.sendTransaction(tx, [relayer, ...signers]);
  const result = await c.confirmTransaction(sig, "confirmed");
  if (result.value.err) throw new Error(JSON.stringify(result.value.err));
  return sig;
}
let variant = 0;
async function rejected(label: string, instructions: TransactionInstruction[], expect: RegExp, signers: Keypair[] = []) {
  // A distinct compute limit makes every attempt a distinct transaction, so the runtime's duplicate filter never
  // answers for the program.
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 399_000 - ++variant }), ...instructions);
  tx.feePayer = relayer.publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash;
  tx.sign(relayer, ...signers);
  const sim = await c.simulateTransaction(tx);
  const err = JSON.stringify(sim.value.err);
  assert.ok(sim.value.err, `${label}: expected rejection`);
  assert.match(err, expect, `${label}: ${err}`);
  console.log(`  BLOCKED ${label} → ${err}`);
}
const ownerOf = async (asset: PublicKey) => decodeCoreAsset((await c.getAccountInfo(asset))!.data)!.owner;

// ---- Vault with a Falcon key.
const falcon = await falconFromBytes(Uint8Array.from(await readFile("public/crypto/falcon-512.wasm")).buffer);
const keys = falcon.generate();
const chain = await openChain({ rpc, genesis: await c.getGenesisHash(), program: program.toBase58(), domain: domainHex }, keys.publicKey);
const vault = chain.vault;
await send([SystemProgram.transfer({ fromPubkey: relayer.publicKey, toPubkey: vault, lamports: 100_000_000 })]);
await send([initializeIx(chain, relayer.publicKey, keys.publicKey)]);
console.log("vault:", vault.toBase58());

// ---- Core assets owned by the vault: two loose, one in a collection.
const collection = Keypair.generate();
await send([createCollection(collection.publicKey, relayer.publicKey)], [collection]);
const mint = async (name: string, inCollection = false) => {
  const asset = Keypair.generate();
  await send([createAsset(asset.publicKey, relayer.publicKey, vault, inCollection ? collection.publicKey : null, name)], [asset]);
  assert.ok((await ownerOf(asset.publicKey)).equals(vault));
  return asset.publicKey;
};
const [a1, a2, a3, a4] = [await mint("Loose #1"), await mint("Loose #2"), await mint("In collection #3", true), await mint("Loose #4")];
console.log("minted 4 Core assets to the vault (one in a collection)");

const recipient = Keypair.generate().publicKey;
const other = Keypair.generate().publicKey;
async function terms(over: Partial<Withdrawal> = {}): Promise<Withdrawal> {
  const nonce = (await readVault(chain))!.nonce;
  return { amount: 1n, nonce, expires: BigInt(await c.getSlot("confirmed")) + 100n, reimbursement: FEE, ...over };
}
const sign = (to: PublicKey, asset: PublicKey, request: Withdrawal) => padSignature(falcon.sign(coreIntent(chain, to, asset, request), keys.secretKey));
const ix = (to: PublicKey, asset: PublicKey, col: PublicKey | null, request: Withdrawal, signature: Uint8Array) =>
  coreTransferIx(chain, to, asset, col, request, signature, relayer.publicKey);

// ---- Attacks (before any successful transfer, so the nonce is fresh).
{
  const t = await terms();
  const sig = sign(recipient, a1, t);
  await rejected("recipient swapped after signing", [ix(other, a1, null, t, sig)], /"Custom":2/);
  await rejected("signature reused for a different asset", [ix(recipient, a2, null, t, sig)], /"Custom":2/);
  await rejected("amount changed after signing", [ix(recipient, a1, null, { ...t, amount: 2n }, sig)], /InvalidInstructionData/);
  await rejected("fee raised after signing", [ix(recipient, a1, null, { ...t, reimbursement: 90_000n }, sig)], /"Custom":2/);
  const expired = await terms({ expires: BigInt(await c.getSlot("confirmed")) - 1n });
  await rejected("expired intent", [ix(recipient, a1, null, expired, sign(recipient, a1, expired))], /"Custom":1/);
  const stale = await terms({ nonce: t.nonce + 5n });
  await rejected("wrong nonce", [ix(recipient, a1, null, stale, sign(recipient, a1, stale))], /"Custom":1/);
  const t3 = await terms();
  await rejected("wrong collection account", [ix(recipient, a3, null, t3, sign(recipient, a3, t3))], /InvalidAccountData/);
  await rejected("fee payer moves the asset by itself", [coreTransfer(a1, null, relayer.publicKey, relayer.publicKey, other)], /"Custom":\d+|InvalidAccountData|MissingRequiredSignature/);
  const notVaults = Keypair.generate();
  await send([createAsset(notVaults.publicKey, relayer.publicKey, relayer.publicKey, null, "Relayer's own")], [notVaults]);
  const t5 = await terms();
  await rejected("asset not owned by the vault", [ix(recipient, notVaults.publicKey, null, t5, sign(recipient, notVaults.publicKey, t5))], /InvalidAccountData/);
}

// ---- Successful transfers, with balance and owner checks.
async function transfer(asset: PublicKey, col: PublicKey | null) {
  const t = await terms();
  const signature = sign(recipient, asset, t);
  const before = { vault: await c.getBalance(vault), payer: await c.getBalance(relayer.publicKey) };
  const instruction = ix(recipient, asset, col, t, signature);
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), instruction);
  tx.feePayer = relayer.publicKey; tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash; tx.sign(relayer);
  const size = tx.serialize().length;
  const sig = await send([instruction]);
  const info = await c.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  assert.ok((await ownerOf(asset)).equals(recipient), "asset now owned by the recipient");
  assert.equal(before.vault - (await c.getBalance(vault)), Number(FEE), "vault paid exactly the signed fee");
  assert.equal((await readVault(chain))!.nonce, t.nonce + 1n, "nonce advanced");
  console.log(`  OK ${col ? "collection asset" : "asset"} → recipient · ${size} B tx · ${info?.meta?.computeUnitsConsumed} CU`);
  return { t, signature, col, asset };
}
const first = await transfer(a1, null);
await transfer(a3, collection.publicKey);
await rejected("replay of a completed transfer", [ix(recipient, first.asset, null, first.t, first.signature)], /InvalidAccountData|"Custom":1/);
const t4 = await terms();
await rejected("replay signature on another asset", [ix(recipient, a4, null, t4, first.signature)], /"Custom":2/);
assert.ok((await ownerOf(a2)).equals(vault) && (await ownerOf(a4)).equals(vault), "untouched assets stay in the vault");
console.log("Core transfer: all checks passed");
