// Falcon-authorized SOL ↔ FALQ swaps (vault instruction 4).
// GET  /api/swap/build  — a Jupiter route for this vault (taker = vault), checked to touch only the FALQ pool and the
//                         vault's own accounts, plus the exact reimbursement the user will sign.
// POST /api/relay {action: "swap"} — the relayer creates any one-time setup, then builds, simulates and sends a v0
//                         transaction (with the swap lookup table) carrying the user's Falcon-signed swap.
// The relayer only pays fees and rent up front; the signed reimbursement repays it from the vault in the same swap.
import { Buffer } from "buffer";
import {
  AddressLookupTableAccount, ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, TransactionMessage, VersionedTransaction,
} from "@solana/web3.js";
import { deployment, swapLookupTable } from "../packages/config";
import { associatedTokenAddress, TOKEN_2022_PROGRAM } from "../packages/sdk/client";
import {
  FALQ_MINT, FALQ_SIDE, MAX_SWAP_REIMBURSEMENT, NATIVE_MINT, routeIsEligible, SOL_SIDE, swapIx, swapSetupIxs, volumeAccumulator,
  wsolAccountIx, type SwapRoute,
} from "../packages/sdk/swap";

const JUPITER_BUILD = "https://api.jup.ag/swap/v2/build";
const PRICE_MICRO_LAMPORTS = 20_000;
const DEFAULT_CU = 400_000; // two non-budget instructions × 200k default; a swap uses ~300k
const SWAP_FEE = 5_000 + Math.ceil((DEFAULT_CU * PRICE_MICRO_LAMPORTS) / 1_000_000);
const SETUP_FEE = 5_000 + Math.ceil((100_000 * PRICE_MICRO_LAMPORTS) / 1_000_000);
const SLIPPAGES = new Set([50, 100, 300]);
const amountPattern = /^[1-9]\d{0,19}$/;

export type SwapDirection = "sol-falq" | "falq-sol";
const sides = (direction: SwapDirection): [typeof SOL_SIDE, typeof SOL_SIDE] => (direction === "sol-falq" ? [SOL_SIDE, FALQ_SIDE] : [FALQ_SIDE, SOL_SIDE]);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Exact reimbursement for a swap from this vault: network fees, the per-swap wSOL account rent (returned to the
 *  vault when the swap closes it) and, on the first swap, the one-time setup accounts the relayer creates. */
export async function swapCosts(connection: Connection, vault: PublicKey) {
  const [falqAccount, accumulator, wsolRent, falqRent, accumulatorRent] = await Promise.all([
    connection.getAccountInfo(associatedTokenAddress(vault, FALQ_MINT, TOKEN_2022_PROGRAM)),
    connection.getAccountInfo(volumeAccumulator(vault)),
    connection.getMinimumBalanceForRentExemption(165),
    connection.getMinimumBalanceForRentExemption(170),
    connection.getMinimumBalanceForRentExemption(137),
  ]);
  const setupNeeded = !falqAccount || !accumulator;
  const setup = setupNeeded ? SETUP_FEE + (falqAccount ? 0 : falqRent) + (accumulator ? 0 : accumulatorRent) : 0;
  const total = BigInt(SWAP_FEE + wsolRent + setup);
  return { setupNeeded, fee: SWAP_FEE, wsolRent, setup, total };
}

async function jupiterRoute(direction: SwapDirection, amount: string, slippage: number, vault: PublicKey, apiKey?: string) {
  const [input, output] = sides(direction);
  const query = new URLSearchParams({
    inputMint: input.mint.toBase58(), outputMint: output.mint.toBase58(), amount, slippageBps: String(slippage),
    taker: vault.toBase58(), onlyDirectRoutes: "true",
  });
  const reply = await fetch(`${JUPITER_BUILD}?${query}`, { headers: apiKey ? { "x-api-key": apiKey } : undefined, signal: AbortSignal.timeout(8000) });
  if (!reply.ok) throw new Error(reply.status === 400 || reply.status === 404 || reply.status === 422 ? "no-route" : "unavailable");
  const data = await reply.json() as {
    inputMint: string; outputMint: string; inAmount: string; outAmount: string; otherAmountThreshold: string;
    swapInstruction?: { programId: string; data: string; accounts: { pubkey: string; isWritable: boolean }[] };
  };
  if (data.inputMint !== input.mint.toBase58() || data.outputMint !== output.mint.toBase58() || data.inAmount !== amount || !data.swapInstruction) {
    throw new Error("unavailable");
  }
  const route: SwapRoute = { accounts: data.swapInstruction.accounts.map((a) => ({ pubkey: a.pubkey, isWritable: a.isWritable })), data: data.swapInstruction.data };
  if (data.swapInstruction.programId !== "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4" || !routeIsEligible(route, vault)) throw new Error("no-route");
  return { route, outAmount: data.outAmount, minOut: data.otherAmountThreshold };
}

const connectionFor = (env: { FALQON_RELAY_RPC?: string }) => new Connection(env.FALQON_RELAY_RPC || deployment.rpc, "confirmed");

export async function handleSwapBuild(request: Request, env: { FALQON_RELAY_RPC?: string; JUPITER_API_KEY?: string }) {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  if (!deployment.enabled || !swapLookupTable) return json({ error: "Swaps are not available yet." }, 503);
  const params = new URL(request.url).searchParams;
  const direction = params.get("direction");
  const amount = params.get("amount") ?? "";
  const slippage = Number(params.get("slippage"));
  let vault: PublicKey;
  try { vault = new PublicKey(params.get("vault") ?? ""); } catch { return json({ error: "Invalid vault." }, 400); }
  if ((direction !== "sol-falq" && direction !== "falq-sol") || !amountPattern.test(amount) || !SLIPPAGES.has(slippage) || PublicKey.isOnCurve(vault.toBytes())) {
    return json({ error: "Choose SOL or FALQ, a valid amount, and a slippage limit." }, 400);
  }
  try {
    const connection = connectionFor(env);
    const [quote, costs] = await Promise.all([jupiterRoute(direction, amount, slippage, vault, env.JUPITER_API_KEY), swapCosts(connection, vault)]);
    return json({ ...quote, reimbursement: costs.total.toString(), costs: { fee: costs.fee, wsolRent: costs.wsolRent, setup: costs.setup }, setupNeeded: costs.setupNeeded });
  } catch (error) {
    if (error instanceof Error && error.message === "no-route") return json({ error: "No direct route for this amount. Try a different amount." }, 422);
    return json({ error: "Swap quotes are temporarily unavailable. Try again." }, 503);
  }
}

/** Relayer side of a swap. `vault` is derived by the caller from the submitted Falcon public key. */
export async function relaySwap(body: Record<string, unknown>, connection: Connection, payer: Keypair, vault: PublicKey) {
  if (!swapLookupTable) return json({ error: "Swaps are not available yet." }, 503);
  const direction = body.direction;
  if (direction !== "sol-falq" && direction !== "falq-sol") return json({ error: "Malformed request." }, 400);
  const route = body.route as SwapRoute;
  if (!route || !Array.isArray(route.accounts) || typeof route.data !== "string" || !routeIsEligible(route, vault)) {
    return json({ error: "This route is not allowed." }, 400);
  }
  const big = (value: unknown) => { if (typeof value !== "string" || !/^\d{1,20}$/.test(value)) throw new Error("Malformed request."); return BigInt(value); };
  const terms = { amount: big(body.amount), minOut: big(body.minOut), nonce: big(body.nonce), expires: big(body.expires), reimbursement: big(body.reimbursement) };
  const signature = Buffer.from(String(body.signature), "base64");
  if (signature.length !== 666 || terms.amount === 0n || terms.minOut === 0n || terms.reimbursement > MAX_SWAP_REIMBURSEMENT) return json({ error: "Malformed request." }, 400);

  // The signed reimbursement must equal what this relayer will actually spend.
  const costs = await swapCosts(connection, vault);
  if (terms.reimbursement !== costs.total) return json({ error: "Fees changed. Review the swap again.", reimbursement: costs.total.toString() }, 409);

  const lookup = await connection.getAddressLookupTable(new PublicKey(swapLookupTable));
  if (!lookup.value) return json({ error: "Swaps are not available yet." }, 503);
  const [input, output] = sides(direction);
  const program = new PublicKey(deployment.program);
  const instructions = [
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRICE_MICRO_LAMPORTS }),
    wsolAccountIx(payer.publicKey, vault),
    swapIx(program, vault, payer.publicKey, input, output, terms, route, signature),
  ];
  const block = await connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: block.blockhash, instructions }).compileToV0Message([lookup.value as AddressLookupTableAccount]);
  const transaction = new VersionedTransaction(message);
  transaction.sign([payer]);
  if (transaction.serialize().length > 1232) return json({ error: "This route is too large. Try a different amount." }, 422);

  // One-time setup first (the swap cannot be simulated before its accounts exist), then the swap is simulated.
  if (costs.setupNeeded) {
    const setup = new Transaction({ feePayer: payer.publicKey, ...block }).add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRICE_MICRO_LAMPORTS }),
      ...(await swapSetupIxs(payer.publicKey, vault)),
    );
    setup.sign(payer);
    const setupSim = await connection.simulateTransaction(setup);
    if (setupSim.value.err) return json({ error: "Could not prepare this wallet for swaps." }, 502);
    const setupSig = await connection.sendRawTransaction(setup.serialize(), { skipPreflight: true, maxRetries: 8 });
    await connection.confirmTransaction({ signature: setupSig, ...block }, "confirmed");
  }

  const simulation = await connection.simulateTransaction(transaction, { sigVerify: false, replaceRecentBlockhash: false });
  if (simulation.value.err) return json({ error: "The network rejected this swap. Review it again.", detail: simulation.value.err }, 400);
  const sent = await connection.sendRawTransaction(transaction.serialize(), { skipPreflight: true, maxRetries: 8 });
  return json({ signature: sent, blockhash: block.blockhash, lastValidBlockHeight: block.lastValidBlockHeight, vault: vault.toBase58() });
}

export { NATIVE_MINT };
