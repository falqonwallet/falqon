// Falcon-authorized swaps between SOL and any token Jupiter can route in one transaction (vault instruction 4).
// GET  /api/swap/build  — a Jupiter route for this vault (taker = vault, limited accounts), size-checked, with the
//                         exact reimbursement the user will sign (fees, per-swap wSOL rent, any one-time setup).
// POST /api/relay {action: "swap"} — the relayer creates any setup (token account, DEX user account, the vault's own
//                         lookup table), then builds, simulates and sends the v0 swap transaction.
// The relayer pays up front only; the Falcon-signed reimbursement repays it from the vault in the same swap.
import { Buffer } from "buffer";
import {
  AddressLookupTableAccount, AddressLookupTableProgram, ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction,
  TransactionInstruction, TransactionMessage, VersionedTransaction,
} from "@solana/web3.js";
import { deployment, swapLookupTable } from "../packages/config";
import { associatedTokenAddress, createAssociatedTokenIx, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../packages/sdk/client";
import { JUPITER, MAX_SWAP_REIMBURSEMENT, NATIVE_MINT, PUMP_AMM, swapIx, swapSetupIxs, volumeAccumulator, wsolAccountIx, type SwapRoute, type SwapSide } from "../packages/sdk/swap";

const JUPITER_BUILD = "https://api.jup.ag/swap/v2/build";
const PRICE = 20_000; // µlamports per CU
const SWAP_FEE = 5_000 + Math.ceil((400_000 * PRICE) / 1_000_000);
const SETUP_FEE = 5_000 + Math.ceil((200_000 * PRICE) / 1_000_000);
const SLIPPAGES = new Set([50, 100, 300]);
const amountPattern = /^[1-9]\d{0,19}$/;
/** Minimal Workers KV surface: remembers each vault's lookup table so a failed or slow request never loses it. */
type Kv = { get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void> };
type Env = { FALQON_RELAY_RPC?: string; JUPITER_API_KEY?: string; SWAP_STATE?: Kv };
const tableKey = (vault: PublicKey) => `table:${vault.toBase58()}`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const connectionFor = (env: Env) => new Connection(env.FALQON_RELAY_RPC || deployment.rpc, "confirmed");

/** Token program and decimals of a mint, read from chain. */
async function sideFor(connection: Connection, mint: PublicKey): Promise<SwapSide & { decimals: number }> {
  if (mint.equals(NATIVE_MINT)) return { mint, tokenProgram: TOKEN_PROGRAM, decimals: 9 };
  const info = await connection.getAccountInfo(mint);
  if (!info || (!info.owner.equals(TOKEN_PROGRAM) && !info.owner.equals(TOKEN_2022_PROGRAM)) || info.data.length < 82) throw new Error("bad-mint");
  return { mint, tokenProgram: info.owner, decimals: info.data[44] };
}

/** The vault's own accounts a route may need, in the order they are stored in the vault's lookup table. */
function vaultAccounts(vault: PublicKey, token: SwapSide, usesPump: boolean) {
  return [vault, associatedTokenAddress(vault, NATIVE_MINT, TOKEN_PROGRAM), associatedTokenAddress(vault, token.mint, token.tokenProgram), ...(usesPump ? [volumeAccumulator(vault)] : [])];
}

/** A vault lookup table is usable only if the relayer controls it and its first entry is this vault. An empty table
 *  is accepted only when the server itself recorded it for this vault (created, extension still pending). */
async function vaultTable(connection: Connection, address: string | null, vault: PublicKey, relayer: PublicKey, allowEmpty = false) {
  if (!address) return null;
  try {
    const table = (await connection.getAddressLookupTable(new PublicKey(address))).value;
    if (!table || !table.state.authority?.equals(relayer) || table.state.deactivationSlot !== BigInt("18446744073709551615")) return null;
    const first = table.state.addresses[0];
    if (first ? !first.equals(vault) : !allowEmpty) return null;
    return table;
  } catch { return null; }
}

/** The vault's table: the one the client remembers, otherwise the one this server recorded for the vault. */
async function findVaultTable(connection: Connection, env: Env, given: string | null, vault: PublicKey, relayer: PublicKey) {
  const fromClient = await vaultTable(connection, given, vault, relayer);
  if (fromClient) return fromClient;
  const stored = await env.SWAP_STATE?.get(tableKey(vault)).catch(() => null);
  return stored ? vaultTable(connection, stored, vault, relayer, true) : null;
}


/** Setup, size and exact costs for a given route. Used for the quote and again by the relayer on the signed route. */
async function evaluate(connection: Connection, relayer: PublicKey, vault: PublicKey, input: SwapSide, output: SwapSide, token: SwapSide,
  route: SwapRoute, jupiterTables: string[], table: AddressLookupTableAccount | null, shared: AddressLookupTableAccount, amount: bigint) {
  if (Buffer.from(route.data, "base64").length > 255 || route.accounts.length > 64) return null;
  const usesPump = route.accounts.some((a) => a.pubkey === PUMP_AMM.toBase58());
  const needed = vaultAccounts(vault, token, usesPump);
  const missing = needed.filter((k) => !table?.state.addresses.some((a) => a.equals(k)));
  const loaded = (await Promise.all(jupiterTables.slice(0, 4).map((k) => connection.getAddressLookupTable(new PublicKey(k))))).map((r) => r.value).filter(Boolean) as AddressLookupTableAccount[];
  // Size check as the relayer will send it, assuming the vault table holds every vault account after setup.
  const vaultLike = new AddressLookupTableAccount({ key: table?.key ?? Keypair.generate().publicKey, state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: [...(table?.state.addresses ?? []), ...missing] } });
  const terms = { amount, minOut: 1n, nonce: 0n, expires: 0n, reimbursement: 0n };
  const message = new TransactionMessage({ payerKey: relayer, recentBlockhash: Keypair.generate().publicKey.toBase58(), instructions: [
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRICE }), wsolAccountIx(relayer, vault),
    swapIx(new PublicKey(deployment.program), vault, relayer, input, output, terms, route, new Uint8Array(666)),
  ] });
  try { if (new VersionedTransaction(message.compileToV0Message([shared, vaultLike, ...loaded])).serialize().length > 1232) return null; } catch { return null; }
  const [tokenAccount, accumulator, wsolRent, tokenRent, accumulatorRent] = await Promise.all([
    connection.getAccountInfo(associatedTokenAddress(vault, token.mint, token.tokenProgram)),
    usesPump ? connection.getAccountInfo(volumeAccumulator(vault)) : Promise.resolve({} as unknown),
    connection.getMinimumBalanceForRentExemption(165),
    connection.getMinimumBalanceForRentExemption(token.tokenProgram.equals(TOKEN_2022_PROGRAM) ? 170 : 165),
    connection.getMinimumBalanceForRentExemption(137),
  ]);
  const needTokenAccount = !tokenAccount;
  const needAccumulator = usesPump && !accumulator;
  const tableRent = table
    ? (await connection.getMinimumBalanceForRentExemption(56 + 32 * (table.state.addresses.length + missing.length))) - (await connection.getMinimumBalanceForRentExemption(56 + 32 * table.state.addresses.length))
    : await connection.getMinimumBalanceForRentExemption(56 + 32 * missing.length);
  const setupNeeded = needTokenAccount || needAccumulator || missing.length > 0;
  const setup = setupNeeded ? SETUP_FEE + (needTokenAccount ? tokenRent : 0) + (needAccumulator ? accumulatorRent : 0) + (missing.length ? tableRent : 0) : 0;
  const reimbursement = BigInt(SWAP_FEE + wsolRent + setup);
  if (reimbursement > MAX_SWAP_REIMBURSEMENT) throw new Error("too-costly");
  return { needTokenAccount, needAccumulator, table, missing, costs: { fee: SWAP_FEE, wsolRent, setup }, reimbursement };
}

type Plan = {
  route: SwapRoute; outAmount: string; minOut: string; jupiterTables: string[];
  input: SwapSide & { decimals: number }; output: SwapSide & { decimals: number }; token: SwapSide;
  needTokenAccount: boolean; needAccumulator: boolean; table: AddressLookupTableAccount | null; missing: PublicKey[];
  costs: { fee: number; wsolRent: number; setup: number }; reimbursement: bigint;
};

async function plan(connection: Connection, env: Env, relayer: PublicKey, vault: PublicKey, inputMint: PublicKey, outputMint: PublicKey, amount: string, slippage: number, tableAddress: string | null): Promise<Plan> {
  if (!inputMint.equals(NATIVE_MINT) && !outputMint.equals(NATIVE_MINT)) throw new Error("one-side-sol");
  if (inputMint.equals(outputMint)) throw new Error("same");
  const [input, output] = await Promise.all([sideFor(connection, inputMint), sideFor(connection, outputMint)]);
  const token = inputMint.equals(NATIVE_MINT) ? output : input;
  const shared = swapLookupTable ? (await connection.getAddressLookupTable(new PublicKey(swapLookupTable))).value : null;
  if (!shared) throw new Error("unavailable");
  const table = await findVaultTable(connection, env, tableAddress, vault, relayer);

  for (const maxAccounts of ["26", "20", "16"]) {
    const query = new URLSearchParams({ inputMint: inputMint.toBase58(), outputMint: outputMint.toBase58(), amount, slippageBps: String(slippage), taker: vault.toBase58(), maxAccounts });
    const reply = await fetch(`${JUPITER_BUILD}?${query}`, { headers: env.JUPITER_API_KEY ? { "x-api-key": env.JUPITER_API_KEY } : undefined, signal: AbortSignal.timeout(8000) });
    if (reply.status === 429) throw new Error("busy");
    if (!reply.ok) continue;
    const data = await reply.json() as {
      inputMint: string; outputMint: string; inAmount: string; outAmount: string; otherAmountThreshold: string;
      swapInstruction?: { programId: string; data: string; accounts: { pubkey: string; isWritable: boolean }[] };
      addressesByLookupTableAddress?: Record<string, string[]> | null;
    };
    if (!data.swapInstruction || data.swapInstruction.programId !== JUPITER.toBase58() || data.inAmount !== amount
        || data.inputMint !== inputMint.toBase58() || data.outputMint !== outputMint.toBase58()) continue;
    const route: SwapRoute = { accounts: data.swapInstruction.accounts.map((a) => ({ pubkey: a.pubkey, isWritable: a.isWritable })), data: data.swapInstruction.data };
    if (Buffer.from(route.data, "base64").length > 255 || route.accounts.length > 64) continue;
    const jupiterTables = Object.keys(data.addressesByLookupTableAddress ?? {});
    const evaluated = await evaluate(connection, relayer, vault, input, output, token, route, jupiterTables, table, shared, BigInt(amount));
    if (!evaluated) continue;
    return { route, outAmount: data.outAmount, minOut: data.otherAmountThreshold, jupiterTables, input, output, token, ...evaluated };
  }
  throw new Error("no-route");
}

const errorFor = (error: unknown) => {
  const message = error instanceof Error ? error.message : "";
  if (message === "no-route") return json({ error: "This token can't be swapped from your wallet yet. Try another token or amount." }, 422);
  if (message === "busy") return json({ error: "Swaps are busy right now. Try again in a moment." }, 503);
  if (message === "one-side-sol" || message === "same") return json({ error: "Swap between SOL and a token." }, 400);
  if (message === "bad-mint") return json({ error: "That doesn't look like a token address." }, 400);
  if (message === "too-costly") return json({ error: "Setup for this token costs more than one swap can cover." }, 422);
  return json({ error: "Swaps are unavailable right now. Try again." }, 503);
};

export async function handleSwapBuild(request: Request, env: Env & { FALQON_RELAYER_PUBLIC?: string }, relayerKey: PublicKey | null) {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  if (!deployment.enabled || !swapLookupTable || !relayerKey) return json({ error: "Swaps are not available yet." }, 503);
  const params = new URL(request.url).searchParams;
  const amount = params.get("amount") ?? "";
  const slippage = Number(params.get("slippage"));
  let vault: PublicKey, inputMint: PublicKey, outputMint: PublicKey;
  try { vault = new PublicKey(params.get("vault") ?? ""); inputMint = new PublicKey(params.get("inputMint") ?? ""); outputMint = new PublicKey(params.get("outputMint") ?? ""); }
  catch { return json({ error: "Invalid request." }, 400); }
  if (!amountPattern.test(amount) || !SLIPPAGES.has(slippage) || PublicKey.isOnCurve(vault.toBytes())) return json({ error: "Enter a valid amount." }, 400);
  try {
    const p = await plan(connectionFor(env), env, relayerKey, vault, inputMint, outputMint, amount, slippage, params.get("table"));
    return json({
      route: p.route, outAmount: p.outAmount, minOut: p.minOut, reimbursement: p.reimbursement.toString(), costs: p.costs,
      setupNeeded: p.costs.setup > 0, jupiterTables: p.jupiterTables, table: p.table?.key.toBase58() ?? null,
      input: { mint: p.input.mint.toBase58(), tokenProgram: p.input.tokenProgram.toBase58(), decimals: p.input.decimals },
      output: { mint: p.output.mint.toBase58(), tokenProgram: p.output.tokenProgram.toBase58(), decimals: p.output.decimals },
    });
  } catch (error) { return errorFor(error); }
}

async function sendAndConfirm(connection: Connection, payer: Keypair, instructions: TransactionInstruction[], simulate = true) {
  const block = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer.publicKey, ...block }).add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRICE }), ...instructions);
  tx.sign(payer);
  if (simulate) {
    const sim = await connection.simulateTransaction(tx);
    if (sim.value.err) throw new Error("setup-failed");
  }
  const signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 8 });
  // Bounded polling: a Worker request has a subrequest budget, so never poll open-ended.
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const status = (await connection.getSignatureStatuses([signature])).value[0];
    if (status?.err) throw new Error("setup-failed");
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return;
  }
  // Not confirmed yet; the next step re-reads chain state, so a late landing is picked up then.
}

/** One-time setup for this vault and token, all paid by the relayer and repaid by the signed reimbursement.
 *  Runs ONE step per request (a Worker request has a subrequest budget); returns null while more steps remain,
 *  and the client repeats the same signed request. Every step re-reads chain state, so repeats are idempotent. */
async function setupStep(connection: Connection, payer: Keypair, vault: PublicKey, p: Plan, env: Env): Promise<PublicKey | null> {
  const pre: TransactionInstruction[] = [];
  if (p.needTokenAccount) pre.push(createAssociatedTokenIx(payer.publicKey, vault, p.token.mint, p.token.tokenProgram));
  if (p.needAccumulator) pre.push((await swapSetupIxs(payer.publicKey, vault))[1]);
  if (pre.length) { await sendAndConfirm(connection, payer, pre); return null; }
  if (p.missing.length && !p.table) {
    // The Core-BPF lookup-table program wants a very recent slot, which a simulation against an older bank rejects,
    // so this is sent without simulating. The address is recorded first so it can never be lost.
    const [create, address] = AddressLookupTableProgram.createLookupTable({ authority: payer.publicKey, payer: payer.publicKey, recentSlot: (await connection.getSlot("processed")) - 1 });
    const extend = AddressLookupTableProgram.extendLookupTable({ lookupTable: address, authority: payer.publicKey, payer: payer.publicKey, addresses: p.missing });
    await env.SWAP_STATE?.put(tableKey(vault), address.toBase58()).catch(() => {});
    await sendAndConfirm(connection, payer, [create, extend], false).catch(() => {});
    return null;
  }
  if (!p.table) throw new Error("setup-failed");
  if (p.missing.length) {
    await sendAndConfirm(connection, payer, [AddressLookupTableProgram.extendLookupTable({ lookupTable: p.table.key, authority: payer.publicKey, payer: payer.publicKey, addresses: p.missing })]);
    return null;
  }
  // New entries become usable one slot after the extension; keep a small margin so the swap is not dropped by a
  // leader that has not seen the extension yet.
  if (BigInt(p.table.state.lastExtendedSlot) + 2n >= BigInt(await connection.getSlot("confirmed"))) return null;
  return p.table.key;
}

/** Relayer side of a swap. `vault` is derived by the caller from the submitted Falcon public key. */
export async function relaySwap(body: Record<string, unknown>, connection: Connection, payer: Keypair, vault: PublicKey, env: Env) {
  if (!swapLookupTable) return json({ error: "Swaps are not available yet." }, 503);
  let inputMint: PublicKey, outputMint: PublicKey;
  try { inputMint = new PublicKey(String(body.inputMint)); outputMint = new PublicKey(String(body.outputMint)); } catch { return json({ error: "Malformed request." }, 400); }
  const big = (value: unknown) => { if (typeof value !== "string" || !/^\d{1,20}$/.test(value)) throw new Error("Malformed request."); return BigInt(value); };
  const terms = { amount: big(body.amount), minOut: big(body.minOut), nonce: big(body.nonce), expires: big(body.expires), reimbursement: big(body.reimbursement) };
  const signature = Buffer.from(String(body.signature), "base64");
  const route = body.route as SwapRoute;
  if (signature.length !== 666 || terms.amount === 0n || terms.minOut === 0n || !route || !Array.isArray(route.accounts) || typeof route.data !== "string") {
    return json({ error: "Malformed request." }, 400);
  }
  const jupiterTablesIn = Array.isArray(body.jupiterTables) ? body.jupiterTables.map(String).slice(0, 4) : [];
  let p: Plan;
  try {
    // Costs and setup come from the exact route the user signed (the program checks that route against the Falcon
    // signature, so nobody can swap in another one).
    if (!inputMint.equals(NATIVE_MINT) && !outputMint.equals(NATIVE_MINT)) throw new Error("one-side-sol");
    const [input, output] = await Promise.all([sideFor(connection, inputMint), sideFor(connection, outputMint)]);
    const token = inputMint.equals(NATIVE_MINT) ? output : input;
    const shared = (await connection.getAddressLookupTable(new PublicKey(swapLookupTable))).value;
    if (!shared) throw new Error("unavailable");
    const table = await findVaultTable(connection, env, typeof body.table === "string" ? body.table : null, vault, payer.publicKey);
    const evaluated = await evaluate(connection, payer.publicKey, vault, input, output, token, route, jupiterTablesIn, table, shared, terms.amount);
    if (!evaluated) throw new Error("no-route");
    p = { route, outAmount: "0", minOut: terms.minOut.toString(), jupiterTables: jupiterTablesIn, input, output, token, ...evaluated };
  } catch (error) { return errorFor(error); }
  // The signed reimbursement covers the quoted setup. Once the relayer has done part of that setup (earlier steps of
  // this same swap), what is still needed is lower; it must never be higher than what the user signed.
  if (terms.reimbursement < p.reimbursement) return json({ error: "Fees changed. Review the swap again.", reimbursement: p.reimbursement.toString() }, 409);

  let table: PublicKey | null;
  try { table = await setupStep(connection, payer, vault, p, env); } catch { return json({ error: "Setting up your wallet for this token failed. Nothing was swapped. Please try again." }, 502); }
  if (!table) return json({ pending: "setup", table: p.table?.key.toBase58() ?? null }, 202);
  const tables = (await Promise.all([swapLookupTable, table.toBase58(), ...jupiterTablesIn]
    .map((k) => connection.getAddressLookupTable(new PublicKey(k))))).map((r) => r.value).filter(Boolean) as AddressLookupTableAccount[];
  const block = await connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: block.blockhash, instructions: [
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRICE }), wsolAccountIx(payer.publicKey, vault),
    swapIx(new PublicKey(deployment.program), vault, payer.publicKey, p.input, p.output, terms, route, signature),
  ] }).compileToV0Message(tables);
  const transaction = new VersionedTransaction(message);
  transaction.sign([payer]);
  if (transaction.serialize().length > 1232) return json({ error: "This route is too large right now. Try a different amount." }, 422);
  const simulation = await connection.simulateTransaction(transaction, { sigVerify: false });
  if (simulation.value.err) return json({ error: "The swap would not go through at this price. Review it again.", detail: simulation.value.err, table: table.toBase58() }, 400);
  const sent = await connection.sendRawTransaction(transaction.serialize(), { skipPreflight: true, maxRetries: 8 });
  return json({ signature: sent, blockhash: block.blockhash, lastValidBlockHeight: block.lastValidBlockHeight, vault: vault.toBase58(), table: table.toBase58() });
}

export { NATIVE_MINT };
