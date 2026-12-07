import { Buffer } from "buffer";
import { PublicKey } from "@solana/web3.js";
import { deployment } from "../packages/config";
import { MAX_U64 } from "../packages/sdk/protocol";
import { swapPairs, swapSlippageOptions, type SwapQuote } from "../packages/swap-preview";

const jupiterBuild = "https://api.jup.ag/swap/v2/build";
const amountPattern = /^[1-9]\d{0,19}$/;

function validAmount(value: unknown): value is string {
  return typeof value === "string" && amountPattern.test(value) && BigInt(value) <= MAX_U64;
}

export async function handleSwapQuote(request: Request, env: { JUPITER_API_KEY?: string }): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  if (request.method !== "GET") {
    return Response.json({ error: "Method not allowed." }, { status: 405, headers: { ...headers, Allow: "GET" } });
  }
  const params = new URL(request.url).searchParams;
  const direction = params.get("direction");
  const amount = params.get("amount");
  const slippage = swapSlippageOptions.find((option) => String(option) === params.get("slippage"));
  if ((direction !== "sol-falq" && direction !== "falq-sol") || !validAmount(amount) || slippage === undefined) {
    return Response.json({ error: "Choose SOL or FALQ, a valid amount, and a slippage limit." }, { status: 400, headers });
  }

  try {
    const { input, output } = swapPairs[direction];
    // Jupiter requires a taker. Quoting with a dedicated public PDA keeps the
    // user's vault address out of the provider request.
    const [taker] = PublicKey.findProgramAddressSync([Buffer.from("swap-quote")], new PublicKey(deployment.program));
    const query = new URLSearchParams({
      inputMint: input.mint, outputMint: output.mint, amount, slippageBps: String(slippage), taker: taker.toBase58(),
    });
    const fetchQuote = () => fetch(`${jupiterBuild}?${query}`, {
      headers: env.JUPITER_API_KEY ? { "x-api-key": env.JUPITER_API_KEY } : undefined,
      signal: AbortSignal.timeout(7000),
    });
    let upstream = await fetchQuote();
    if (upstream.status === 429) {
      const seconds = Number(upstream.headers.get("Retry-After"));
      await upstream.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, seconds > 0 ? Math.min(seconds, 5) * 1000 : 2500));
      upstream = await fetchQuote();
    }
    if (upstream.status === 400 || upstream.status === 404 || upstream.status === 422) {
      return Response.json({ error: "No route for this amount. Try a different amount." }, { status: 422, headers });
    }
    if (!upstream.ok) throw new Error("Jupiter quote unavailable");
    const data = await upstream.json() as {
      inputMint: unknown; outputMint: unknown; inAmount: unknown;
      outAmount: unknown; otherAmountThreshold: unknown;
    } | null;
    if (!data || data.inputMint !== input.mint || data.outputMint !== output.mint || data.inAmount !== amount ||
        !validAmount(data.outAmount) || !validAmount(data.otherAmountThreshold) ||
        BigInt(data.otherAmountThreshold) > BigInt(data.outAmount)) throw new Error("Invalid quote");
    const quote: SwapQuote = { outAmount: data.outAmount, minOut: data.otherAmountThreshold };
    return Response.json(quote, { headers });
  } catch {
    return Response.json({ error: "Jupiter quotes are temporarily unavailable. Try again." }, { status: 503, headers });
  }
}
