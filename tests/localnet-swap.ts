// Prototype test: Falcon-authorized SOL ↔ FALQ swap through Jupiter from a Falqon vault, on a local validator
// that clones Jupiter, PumpSwap, the FALQ mint and the FALQ pool from mainnet (see handoff.md, swap plan).
// Env: SWAP_PROGRAM_ID, SWAP_DOMAIN (hex, the domain the program was built with), SWAP_RPC (default localhost).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  AddressLookupTableProgram, ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, Transaction,
  TransactionInstruction, TransactionMessage, VersionedTransaction,
} from "@solana/web3.js";
import { falconFromBytes, padSignature } from "../packages/falcon/index.ts";
import { initializeIx, openChain, readVault } from "../packages/sdk/client.ts";
import { FALQ_SIDE, routeIsEligible, SOL_SIDE, swapIntent, swapIx as sdkSwapIx } from "../packages/sdk/swap.ts";

const rpc = process.env.SWAP_RPC || "http://127.0.0.1:8899";
const c = new Connection(rpc, "confirmed");
const program = new PublicKey(process.env.SWAP_PROGRAM_ID ?? "");
const domainHex = process.env.SWAP_DOMAIN ?? "";
const SOL = "So11111111111111111111111111111111111111112";
const FALQ = "Fp2Gh2eG6LzEdmVUhdi9abSSmW3tfMmtgJmJgcj2pump";
const TOKEN = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN22 = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const ATA = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const JUPITER = new PublicKey("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const ata = (owner: PublicKey, mint: string, tokenProgram: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), tokenProgram.toBuffer(), new PublicKey(mint).toBuffer()], ATA)[0];
const createAta = (payer: PublicKey, owner: PublicKey, mint: string, tokenProgram: PublicKey) => new TransactionInstruction({
  programId: ATA, data: Buffer.from([1]), keys: [
    { pubkey: payer, isSigner: true, isWritable: true }, { pubkey: ata(owner, mint, tokenProgram), isSigner: false, isWritable: true },
    { pubkey: owner, isSigner: false, isWritable: false }, { pubkey: new PublicKey(mint), isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }, { pubkey: tokenProgram, isSigner: false, isWritable: false },
  ],
});
const PUMP_AMM = new PublicKey("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
const pumpPda = (seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, PUMP_AMM)[0];
const anchorIx = (name: string) => createHash("sha256").update("global:" + name).digest().subarray(0, 8);
/** PumpSwap creates a per-user volume accumulator on first trade, paid by the user. A vault cannot pay through
 *  System, so the relayer creates it once beforehand (permissionless PumpSwap instruction, payer = relayer). */
const initVolumeAccumulator = (payer: PublicKey, user: PublicKey) => new TransactionInstruction({
  programId: PUMP_AMM, data: Buffer.from(anchorIx("init_user_volume_accumulator")), keys: [
    { pubkey: payer, isSigner: true, isWritable: true }, { pubkey: user, isSigner: false, isWritable: false },
    { pubkey: pumpPda([Buffer.from("user_volume_accumulator"), user.toBuffer()]), isSigner: false, isWritable: true },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    { pubkey: pumpPda([Buffer.from("__event_authority")]), isSigner: false, isWritable: false },
    { pubkey: PUMP_AMM, isSigner: false, isWritable: false },
  ],
});
const u64 = (v: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(v); return b; };

// ---- Setup: relayer, Falcon key, vault.
const relayer = Keypair.generate();
await c.confirmTransaction(await c.requestAirdrop(relayer.publicKey, 5e9), "confirmed");
const falcon = await falconFromBytes(Uint8Array.from(await readFile("public/crypto/falcon-512.wasm")).buffer);
const keys = falcon.generate();
const chain = await openChain({ rpc, genesis: await c.getGenesisHash(), program: program.toBase58(), domain: domainHex }, keys.publicKey);
const vault = chain.vault;
async function sendLegacy(instructions: TransactionInstruction[]) {
  const tx = new Transaction().add(...instructions);
  const sig = await c.sendTransaction(tx, [relayer]);
  await c.confirmTransaction(sig, "confirmed");
  return sig;
}
await sendLegacy([SystemProgram.transfer({ fromPubkey: relayer.publicKey, toPubkey: vault, lamports: 1_000_000_000 })]);
await sendLegacy([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), initializeIx(chain, relayer.publicKey, keys.publicKey)]);
console.log("vault initialised:", vault.toBase58());
const uva = pumpPda([Buffer.from("user_volume_accumulator"), vault.toBuffer()]);
await sendLegacy([initVolumeAccumulator(relayer.publicKey, vault), createAta(relayer.publicKey, vault, FALQ, TOKEN22)]);
console.log("pumpswap volume accumulator created by relayer:", (await c.getAccountInfo(uva))?.owner.toBase58() === PUMP_AMM.toBase58());

// ---- Jupiter route with the vault as taker; relayer creates the vault's token accounts.
async function route(input: string, output: string, amount: bigint) {
  const q = new URLSearchParams({ inputMint: input, outputMint: output, amount: amount.toString(), slippageBps: "300", taker: vault.toBase58() });
  const reply = await fetch("https://api.jup.ag/swap/v2/build?" + q);
  assert.equal(reply.status, 200, "jupiter build");
  return reply.json() as Promise<{ outAmount: string; otherAmountThreshold: string; swapInstruction: { programId: string; data: string; accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[] } }>;
}
const wsolAta = ata(vault, SOL, TOKEN);
const falqAta = ata(vault, FALQ, TOKEN22);

// ---- Lookup table with every fixed route account (built from a first quote).
const first = await route(SOL, FALQ, 10_000_000n);
const fixed = [...new Set(first.swapInstruction.accounts.map((a) => a.pubkey))]
  .filter((k) => ![vault.toBase58(), wsolAta.toBase58(), falqAta.toBase58(), uva.toBase58()].includes(k)).map((k) => new PublicKey(k));
const slot = await c.getSlot("finalized");
const [createAlt, altAddress] = AddressLookupTableProgram.createLookupTable({ authority: relayer.publicKey, payer: relayer.publicKey, recentSlot: slot });
await sendLegacy([createAlt, AddressLookupTableProgram.extendLookupTable({
  lookupTable: altAddress, authority: relayer.publicKey, payer: relayer.publicKey,
  addresses: [...fixed, program, ATA, SystemProgram.programId, ComputeBudgetProgram.programId, TOKEN, TOKEN22, JUPITER, new PublicKey(SOL), new PublicKey(FALQ)],
})]);
// Addresses become usable one slot after the extension: wait until the table is filled and a slot has passed.
let alt = (await c.getAddressLookupTable(altAddress)).value!;
for (let i = 0; i < 30 && (!alt || alt.state.addresses.length === 0 || (await c.getSlot()) <= Number(alt.state.lastExtendedSlot) + 1); i++) {
  await new Promise((r) => setTimeout(r, 500));
  alt = (await c.getAddressLookupTable(altAddress)).value!;
}
console.log("lookup table addresses:", alt.state.addresses.length);

// ---- Build and sign one swap.
type Built = Awaited<ReturnType<typeof route>>;
function swapIx(input: string, output: string, amount: bigint, minOut: bigint, nonce: bigint, expires: bigint, reimbursement: bigint, built: Built, tamper?: (data: Buffer) => void) {
  const accounts = built.swapInstruction.accounts;
  const routeData = Buffer.from(built.swapInstruction.data, "base64");
  const hash = createHash("sha256");
  accounts.forEach((a) => hash.update(new PublicKey(a.pubkey).toBuffer()));
  hash.update(routeData);
  const routeHash = hash.digest();
  const intent = Buffer.alloc(248);
  intent.write("FALQON-INTENT\0", 0, "latin1"); intent[14] = 2; intent[15] = 4;
  [Buffer.from(domainHex, "hex"), program.toBuffer(), vault.toBuffer(), new PublicKey(input).toBuffer(), new PublicKey(output).toBuffer()]
    .forEach((part, i) => part.copy(intent, 16 + i * 32));
  [amount, minOut, nonce, expires, reimbursement].forEach((v, i) => u64(v).copy(intent, 176 + i * 8));
  routeHash.copy(intent, 216);
  const signature = padSignature(falcon.sign(intent, keys.secretKey));
  const fields = Buffer.concat([u64(amount), u64(minOut), u64(nonce), u64(expires), u64(reimbursement)]);
  const routeLen = Buffer.from([routeData.length]);
  const data = Buffer.concat([Buffer.from([4]), fields, routeLen, routeData, Buffer.from(signature)]);
  tamper?.(data);
  const inProgram = input === SOL ? TOKEN : TOKEN22, outProgram = output === SOL ? TOKEN : TOKEN22;
  return new TransactionInstruction({ programId: program, data, keys: [
    { pubkey: vault, isSigner: false, isWritable: true }, { pubkey: relayer.publicKey, isSigner: true, isWritable: true },
    { pubkey: new PublicKey(input), isSigner: false, isWritable: false }, { pubkey: new PublicKey(output), isSigner: false, isWritable: false },
    { pubkey: ata(vault, input, inProgram), isSigner: false, isWritable: true }, { pubkey: ata(vault, output, outProgram), isSigner: false, isWritable: true },
    { pubkey: inProgram, isSigner: false, isWritable: false }, { pubkey: outProgram, isSigner: false, isWritable: false },
    { pubkey: JUPITER, isSigner: false, isWritable: false },
    { pubkey: program, isSigner: false, isWritable: false },
    ...accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: false, isWritable: a.isWritable })),
  ] });
}
async function v0(instructions: TransactionInstruction[], simulateOnly = false) {
  const { blockhash } = await c.getLatestBlockhash();
  const message = new TransactionMessage({ payerKey: relayer.publicKey, recentBlockhash: blockhash, instructions: [
    // No explicit CU limit: the default is 200k per instruction (400k here), above the ~300k a swap uses.
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), ...instructions,
  ] }).compileToV0Message([alt]);
  const tx = new VersionedTransaction(message);
  tx.sign([relayer]);
  const bytes = tx.serialize().length;
  const sim = await c.simulateTransaction(tx, { sigVerify: false });
  if (simulateOnly || sim.value.err) return { bytes, err: sim.value.err, cu: sim.value.unitsConsumed, logs: sim.value.logs };
  const sig = await c.sendTransaction(tx); await c.confirmTransaction(sig, "confirmed");
  return { bytes, err: null, cu: sim.value.unitsConsumed, sig };
}
const balance = async (account: PublicKey) => BigInt((await c.getTokenAccountBalance(account).catch(() => ({ value: { amount: "0" } }))).value.amount);
const prepare = [createAta(relayer.publicKey, vault, SOL, TOKEN)];

// ---- 1. SOL → FALQ, 0.01 SOL.
let state = (await readVault(chain))!;
let built = await route(SOL, FALQ, 10_000_000n);
let expires = BigInt(await c.getSlot()) + 300n;
const lamportsBefore = await c.getBalance(vault);
let ix = swapIx(SOL, FALQ, 10_000_000n, BigInt(built.otherAmountThreshold), state.nonce, expires, 10_000n, built);
// Attack: a tampered min_out (signature no longer matches) must fail.
const bad = await v0([...prepare, swapIx(SOL, FALQ, 10_000_000n, BigInt(built.otherAmountThreshold), state.nonce, expires, 10_000n, built, (d) => { d[9] ^= 1; })], true);
assert.ok(bad.err, "tampered min_out must be rejected"); console.log("rejected: tampered terms →", JSON.stringify(bad.err));
// Attacks that must fail before any funds move.
const expect = async (label: string, instructions: TransactionInstruction[], pattern: RegExp) => {
  const r = await v0(instructions, true);
  assert.ok(r.err && pattern.test(JSON.stringify(r.err)), `${label}: ${JSON.stringify(r.err)}`);
  console.log(`rejected: ${label} → ${JSON.stringify(r.err)}`);
};
const minHigh = BigInt(built.outAmount) * 2n;
await expect("min out above what the pool gives", [...prepare, swapIx(SOL, FALQ, 10_000_000n, minHigh, state.nonce, expires, 10_000n, built)], /Custom":3|Custom":6/);
await expect("expired terms", [...prepare, swapIx(SOL, FALQ, 10_000_000n, BigInt(built.otherAmountThreshold), state.nonce, BigInt(await c.getSlot()) - 1n, 10_000n, built)], /Custom":1/);
const wrongProgram = swapIx(SOL, FALQ, 10_000_000n, BigInt(built.otherAmountThreshold), state.nonce, expires, 10_000n, built);
wrongProgram.keys[8] = { pubkey: TOKEN, isSigner: false, isWritable: false };
await expect("CPI target other than Jupiter", [...prepare, wrongProgram], /InvalidArgument/);
const swappedOutput = swapIx(SOL, FALQ, 10_000_000n, BigInt(built.otherAmountThreshold), state.nonce, expires, 10_000n, built);
swappedOutput.keys[5] = { pubkey: wsolAta, isSigner: false, isWritable: true };
await expect("output account that is not the vault FALQ account", [...prepare, swappedOutput], /InvalidArgument/);
await expect("reimbursement above the cap", [...prepare, swapIx(SOL, FALQ, 10_000_000n, BigInt(built.otherAmountThreshold), state.nonce, expires, 7_000_000n, built)], /InvalidInstructionData/);
const altered = await route(SOL, FALQ, 9_000_000n);
const routeSwap = swapIx(SOL, FALQ, 10_000_000n, BigInt(built.otherAmountThreshold), state.nonce, expires, 10_000n, built);
routeSwap.keys.splice(10, altered.swapInstruction.accounts.length, ...altered.swapInstruction.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: false, isWritable: a.isWritable })));
const routeData = Buffer.from(altered.swapInstruction.data, "base64");
routeSwap.data = Buffer.concat([routeSwap.data.subarray(0, 41), Buffer.from([routeData.length]), routeData, routeSwap.data.subarray(routeSwap.data.length - 666)]);
await expect("relayer swaps in a different route", [...prepare, routeSwap], /Custom":2/);

let result = await v0([...prepare, ix]);
if (result.err) { console.log(result.logs?.filter((l) => !l.includes("ATokenGP") && !l.includes("GetAccountDataSize")).slice(-30).join("\n")); throw new Error("swap failed " + JSON.stringify(result.err)); }
const falqGot = await balance(falqAta);
console.log(`SOL→FALQ ok: ${result.bytes} B, ${result.cu} CU, received ${Number(falqGot) / 1e6} FALQ (min ${Number(built.otherAmountThreshold) / 1e6}), vault SOL Δ ${(await c.getBalance(vault) - lamportsBefore) / 1e9}`);
assert.ok(falqGot >= BigInt(built.otherAmountThreshold));
assert.equal(await c.getAccountInfo(wsolAta), null, "wSOL account closed after swap");
// Attack: replaying the same signed swap must fail (nonce consumed).
const replay = await v0([...prepare, ix], true);
assert.ok(replay.err, "replay must be rejected"); console.log("rejected: replay →", JSON.stringify(replay.err));

// ---- 2. FALQ → SOL, half of what we received.
state = (await readVault(chain))!;
const back = falqGot / 2n;
built = await route(FALQ, SOL, back);
expires = BigInt(await c.getSlot()) + 300n;
const solBefore = await c.getBalance(vault);
// This leg is built entirely with the shared SDK (packages/sdk/swap.ts), proving it matches the program.
const sdkRoute = { accounts: built.swapInstruction.accounts.map((a) => ({ pubkey: a.pubkey, isWritable: a.isWritable })), data: built.swapInstruction.data };
assert.ok(routeIsEligible(sdkRoute, vault), "route eligible for this vault");
const terms = { amount: back, minOut: BigInt(built.otherAmountThreshold), nonce: state.nonce, expires, reimbursement: 10_000n };
const sdkIntent = await swapIntent(domainHex, program, vault, FALQ_SIDE, SOL_SIDE, terms, sdkRoute);
ix = sdkSwapIx(program, vault, relayer.publicKey, FALQ_SIDE, SOL_SIDE, terms, sdkRoute, padSignature(falcon.sign(sdkIntent, keys.secretKey)));
result = await v0([...prepare, ix]);
if (result.err) { console.log(result.logs?.slice(-20).join("\n")); throw new Error("swap back failed " + JSON.stringify(result.err)); }
console.log(`FALQ→SOL ok: ${result.bytes} B, ${result.cu} CU, vault SOL Δ +${(await c.getBalance(vault) - solBefore) / 1e9} (min ${Number(built.otherAmountThreshold) / 1e9}), FALQ left ${Number(await balance(falqAta)) / 1e6}`);
console.log("ALL SWAP CHECKS PASSED");
process.exit(0);
