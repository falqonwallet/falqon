// Falcon-authorized SOL ↔ FALQ swap (vault instruction 4). Shared by the wallet, the relayer and the tests.
// Layouts mirror programs/falqon-vault/src/{protocol.rs,swap.rs}; keep both in sync.
import { Buffer } from "buffer";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM, associatedTokenAddress, createAssociatedTokenIx, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "./client.ts";
import { DOMAIN_PREFIX, PROTOCOL_VERSION } from "./protocol.ts";

export const SWAP = 4;
export const SWAP_INTENT_SIZE = 248;
export const MAX_SWAP_REIMBURSEMENT = 6_000_000n;
export const JUPITER = new PublicKey("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
export const PUMP_AMM = new PublicKey("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
export const NATIVE_MINT = new PublicKey("So11111111111111111111111111111111111111112");
export const FALQ_MINT = new PublicKey("Fp2Gh2eG6LzEdmVUhdi9abSSmW3tfMmtgJmJgcj2pump");
/** Fixed accounts of the FALQ/SOL PumpSwap route through Jupiter (both directions), plus programs used by a swap.
 *  These go in the relayer's address lookup table; any other non-vault account makes the route ineligible. */
export const SWAP_FIXED_ACCOUNTS = [
  "So11111111111111111111111111111111111111112", "Fp2Gh2eG6LzEdmVUhdi9abSSmW3tfMmtgJmJgcj2pump",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", "D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf",
  "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", "CSMnxon8fnnMfE28ZLiUyeRPkwBb4xVurmktWwiNn5DD",
  "ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw", "cKXoykhgMURNG38ab3bMYhH9cWdrr4E4t5TCu5CrWk2",
  "HqBmrP4gzpbwq9qeabWP48C1nctG6iFxowaUmtgoh6dK", "11111111111111111111111111111111",
  "76pv1B1ZhszrVCdTJtVxG6FLw4QHAQui1chChCvf3gaD", "5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx",
  "6rVkF4HSgy1jrnC3HogfRgPHrq4CtLg5f11URpsC4i9D", "GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "ComputeBudget111111111111111111111111111111",
];

export type SwapSide = { mint: PublicKey; tokenProgram: PublicKey };
export const SOL_SIDE: SwapSide = { mint: NATIVE_MINT, tokenProgram: TOKEN_PROGRAM };
export const FALQ_SIDE: SwapSide = { mint: FALQ_MINT, tokenProgram: TOKEN_2022_PROGRAM };
export type RouteAccount = { pubkey: string; isWritable: boolean };
export type SwapRoute = { accounts: RouteAccount[]; data: string /* base64 */ };
export type SwapTerms = { amount: bigint; minOut: bigint; nonce: bigint; expires: bigint; reimbursement: bigint };

const u64 = (value: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, value, true); return b; };
const hex = (value: string) => Uint8Array.from(value.match(/../g)!, (h) => Number.parseInt(h, 16));

export const volumeAccumulator = (user: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from("user_volume_accumulator"), user.toBuffer()], PUMP_AMM)[0];
const pumpEventAuthority = () => PublicKey.findProgramAddressSync([Buffer.from("__event_authority")], PUMP_AMM)[0];

/** Accounts that belong to one vault and may appear in its route: the vault, its two token accounts, its DEX account. */
export function vaultRouteAccounts(vault: PublicKey) {
  return [vault, associatedTokenAddress(vault, NATIVE_MINT, TOKEN_PROGRAM), associatedTokenAddress(vault, FALQ_MINT, TOKEN_2022_PROGRAM), volumeAccumulator(vault)]
    .map((k) => k.toBase58());
}

/** A route is eligible only if every account is a fixed route account or one of this vault's own accounts. */
export function routeIsEligible(route: SwapRoute, vault: PublicKey) {
  const allowed = new Set([...SWAP_FIXED_ACCOUNTS, ...vaultRouteAccounts(vault)]);
  const data = Buffer.from(route.data, "base64");
  return route.accounts.length > 0 && route.accounts.length <= 40 && data.length > 0 && data.length <= 255
    && route.accounts.every((a) => allowed.has(a.pubkey));
}

export async function routeHash(route: SwapRoute) {
  const parts = [...route.accounts.map((a) => new PublicKey(a.pubkey).toBytes()), Buffer.from(route.data, "base64")];
  const joined = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of parts) { joined.set(p, at); at += p.length; }
  return new Uint8Array(await crypto.subtle.digest("SHA-256", joined));
}

export async function swapIntent(domainHex: string, program: PublicKey, vault: PublicKey, input: SwapSide, output: SwapSide, terms: SwapTerms, route: SwapRoute) {
  const bytes = new Uint8Array(SWAP_INTENT_SIZE);
  bytes.set(DOMAIN_PREFIX, 0); bytes[14] = PROTOCOL_VERSION; bytes[15] = SWAP;
  [hex(domainHex), program.toBytes(), vault.toBytes(), input.mint.toBytes(), output.mint.toBytes()].forEach((part, i) => bytes.set(part, 16 + i * 32));
  [terms.amount, terms.minOut, terms.nonce, terms.expires, terms.reimbursement].forEach((v, i) => bytes.set(u64(v), 176 + i * 8));
  bytes.set(await routeHash(route), 216);
  return bytes;
}

export function swapIx(program: PublicKey, vault: PublicKey, feePayer: PublicKey, input: SwapSide, output: SwapSide, terms: SwapTerms, route: SwapRoute, signature: Uint8Array) {
  const routeData = Buffer.from(route.data, "base64");
  if (routeData.length > 255) throw new Error("Route data too long.");
  if (terms.reimbursement > MAX_SWAP_REIMBURSEMENT) throw new Error("Reimbursement above the swap cap.");
  const data = Buffer.concat([
    Buffer.from([SWAP]), Buffer.from(u64(terms.amount)), Buffer.from(u64(terms.minOut)), Buffer.from(u64(terms.nonce)),
    Buffer.from(u64(terms.expires)), Buffer.from(u64(terms.reimbursement)), Buffer.from([routeData.length]), routeData, Buffer.from(signature),
  ]);
  return new TransactionInstruction({ programId: program, data, keys: [
    { pubkey: vault, isSigner: false, isWritable: true }, { pubkey: feePayer, isSigner: true, isWritable: true },
    { pubkey: input.mint, isSigner: false, isWritable: false }, { pubkey: output.mint, isSigner: false, isWritable: false },
    { pubkey: associatedTokenAddress(vault, input.mint, input.tokenProgram), isSigner: false, isWritable: true },
    { pubkey: associatedTokenAddress(vault, output.mint, output.tokenProgram), isSigner: false, isWritable: true },
    { pubkey: input.tokenProgram, isSigner: false, isWritable: false }, { pubkey: output.tokenProgram, isSigner: false, isWritable: false },
    { pubkey: JUPITER, isSigner: false, isWritable: false }, { pubkey: program, isSigner: false, isWritable: false },
    ...route.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: false, isWritable: a.isWritable })),
  ] });
}

/** Per swap: the vault's wSOL account (closed again by the swap). */
export const wsolAccountIx = (payer: PublicKey, vault: PublicKey) => createAssociatedTokenIx(payer, vault, NATIVE_MINT, TOKEN_PROGRAM);

/** One-time per vault, paid by the relayer: the vault's FALQ account and PumpSwap's per-user volume accumulator. */
export async function swapSetupIxs(payer: PublicKey, vault: PublicKey) {
  const discriminator = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("global:init_user_volume_accumulator"))).slice(0, 8);
  return [
    createAssociatedTokenIx(payer, vault, FALQ_MINT, TOKEN_2022_PROGRAM),
    new TransactionInstruction({ programId: PUMP_AMM, data: Buffer.from(discriminator), keys: [
      { pubkey: payer, isSigner: true, isWritable: true }, { pubkey: vault, isSigner: false, isWritable: false },
      { pubkey: volumeAccumulator(vault), isSigner: false, isWritable: true }, { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: pumpEventAuthority(), isSigner: false, isWritable: false }, { pubkey: PUMP_AMM, isSigner: false, isWritable: false },
    ] }),
  ];
}

export { ASSOCIATED_TOKEN_PROGRAM };
