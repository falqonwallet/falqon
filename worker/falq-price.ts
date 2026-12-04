import { deployment, falqMarket, falqToken } from "../packages/config";
import { handlePrice, type RelayEnv } from "./relay";

const headers = { Accept: "application/json", "User-Agent": "FalqonWallet/1.0 (+https://falqonwallet.com)" };
const STALE_SECONDS = 600;
const lastGoodKey = "https://falqon.internal/falq-price/last-good";

type DexPair = { chainId: string; pairAddress: string; baseToken?: { symbol?: string }; priceUsd?: string | null };

async function get(url: string, cacheSeconds: number): Promise<Response> {
  const init = {
    headers,
    signal: AbortSignal.timeout(5000),
    cf: { cacheEverything: true, cacheTtlByStatus: { "200": cacheSeconds, "300-599": -1 } },
  };
  return fetch(url, init);
}

const valid = (value: unknown) => {
  const price = Number(value);
  return Number.isFinite(price) && price > 0 ? price : null;
};

/** DexScreener pair endpoint: the exact FALQ pool shown on the site. */
async function fromDexScreener(): Promise<number | null> {
  const reply = await get(falqMarket.feedUrl, falqMarket.refreshSeconds);
  if (!reply.ok) return null;
  const data = await reply.json() as { pairs?: DexPair[] | null };
  const pair = data.pairs?.find((item) =>
    `${item.chainId}/${item.pairAddress.toLowerCase()}` === falqMarket.pairPath
    && item.baseToken?.symbol?.toUpperCase() === falqMarket.ticker,
  );
  return valid(pair?.priceUsd);
}

/** GeckoTerminal token price for the FALQ mint, used when DexScreener refuses or times out. */
async function fromGeckoTerminal(): Promise<number | null> {
  const reply = await get(`https://api.geckoterminal.com/api/v2/simple/networks/solana/token_price/${falqToken.mint}`, 60);
  if (!reply.ok) return null;
  const data = await reply.json() as { data?: { attributes?: { token_prices?: Record<string, string> } } };
  return valid(data.data?.attributes?.token_prices?.[falqToken.mint]);
}

/** On-chain: PumpSwap pool reserves (SOL per FALQ) times the SOL/USD price. Needs no third-party price API. */
async function fromPool(env: RelayEnv): Promise<number | null> {
  const rpc = env.FALQON_RELAY_RPC || deployment.rpc;
  const reply = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [[falqMarket.poolReserves.sol, falqMarket.poolReserves.falq], { encoding: "jsonParsed" }] }),
  });
  if (!reply.ok) return null;
  const data = await reply.json() as { result?: { value?: Array<{ data?: { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmountString?: string } } } } } | null> } };
  const [sol, falq] = data.result?.value ?? [];
  if (falq?.data?.parsed?.info?.mint !== falqToken.mint) return null;
  const native = valid(sol?.data?.parsed?.info?.tokenAmount?.uiAmountString);
  const supply = valid(falq?.data?.parsed?.info?.tokenAmount?.uiAmountString);
  const solUsd = await handlePrice().then((r) => (r.ok ? r.json() as Promise<{ usd?: number }> : null)).then((d) => valid(d?.usd));
  return native && supply && solUsd ? valid(native / supply * solUsd) : null;
}

const edgeCache = () => (typeof caches === "undefined" ? null : (caches as unknown as { default: Cache }).default);

export async function handleFalqPrice(request: Request, env: RelayEnv = {}): Promise<Response> {
  if (request.method !== "GET") {
    return new Response(null, { status: 405, headers: { Allow: "GET" } });
  }

  for (const source of [fromDexScreener, fromGeckoTerminal, () => fromPool(env)]) {
    const priceUsd = await source().catch(() => null);
    if (priceUsd === null) continue;
    const reply = Response.json({ priceUsd }, {
      headers: { "Cache-Control": `public, max-age=${falqMarket.refreshSeconds}` },
    });
    // Remember the last good price briefly so a short upstream outage doesn't blank the wallet.
    await edgeCache()?.put(lastGoodKey, Response.json({ priceUsd }, {
      headers: { "Cache-Control": `public, max-age=${STALE_SECONDS}` },
    })).catch(() => {});
    return reply;
  }

  const stale = await edgeCache()?.match(lastGoodKey).catch(() => undefined);
  if (stale) {
    const { priceUsd } = await stale.json() as { priceUsd: number };
    return Response.json({ priceUsd }, { headers: { "Cache-Control": "no-store" } });
  }
  return Response.json({ error: "Price unavailable" }, {
    status: 503,
    headers: { "Cache-Control": "no-store" },
  });
}
