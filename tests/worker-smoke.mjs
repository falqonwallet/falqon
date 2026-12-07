import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "cloudflare:workers") {
      return { url: "data:text/javascript,export const env = {}; export const waitUntil = () => {};", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { default: worker } = await import("../dist/falqon/index.js");
const routes = new Map([
  ["/", /A wallet for the.*post-quantum/s],
  ["/docs", /Use Falqon Wallet\./],
  ["/wallet", /Wallet \| Falqon/],
  ["/terms", /Terms of Service \| Falqon/],
  ["/privacy", /Privacy Policy \| Falqon/],
  ["/seeker", /Falqon Wallet for Seeker/],
]);
const env = { ASSETS: { fetch: async () => new Response(null, { status: 404 }) } };
const context = { waitUntil() {}, passThroughOnException() {} };
const moved = await worker.fetch(new Request("https://falqon.invalid/technology"), env, context);
assert.equal(moved.status, 301);
assert.equal(moved.headers.get("location"), "/#technology");
for (const [path, heading] of routes) {
  const reply = await worker.fetch(new Request(`https://falqon.invalid${path}`), env, context);
  assert.equal(reply.status, 200);
  assert.match(reply.headers.get("content-security-policy"), /script-src 'self' 'wasm-unsafe-eval'/);
  assert.match(reply.headers.get("content-security-policy"), /manifest-src 'self'/);
  assert.equal(reply.headers.get("x-content-type-options"), "nosniff");
  const html = await reply.text();
  assert.match(html, heading);
  // The wallet is a standalone app without the marketing header (and its market bar).
  if (path !== "/wallet") {
    assert.match(html, /class="market-slide" href="https:\/\/dexscreener\.com\/solana\/csmnxon8fnnmfe28zliuyerpkwbb4xvurmktwwinn5dd"/);
    assert.match(html, /class="market-slide" href="https:\/\/stake\.falqonwallet\.com"/);
  }
  for (const [script] of html.matchAll(/<script\b[^>]*>/g)) {
    assert.match(script, /\bsrc=|\btype="application\/json"/, "CSP disallows an executable inline script");
  }
  if (path === "/") {
    assert.match(html, /aria-label="Wallet authorization comparison"/);
    assert.match(html, /href="\/seeker"[^>]*>.*?Solana dApp Store<\/strong><small>Available on Seeker/s);
  }
  if (path === "/wallet") assert.match(html, /rel="manifest" href="\/manifest.webmanifest"/);
  if (path === "/seeker") assert.match(html, /href="solanadappstore:\/\/details\?id=com\.falqonwallet\.wallet"/);
  console.log(`${path} — served by the built worker module`);
}

const priceUrl = "https://falqon.invalid/api/falq-price";
const fetchUpstream = globalThis.fetch;
const pair = {
  chainId: "solana",
  pairAddress: "CSmnXon8fnNmFe28zLiuYerPKwbb4XVuRMkTwwinN5dd",
  baseToken: { symbol: "FALQ" },
  priceUsd: "0.000089123",
};
try {
  globalThis.fetch = async (url) => {
    assert.equal(url, `https://api.dexscreener.com/latest/dex/pairs/solana/${pair.pairAddress.toLowerCase()}`);
    return Response.json({ pairs: [{ ...pair, baseToken: { symbol: "OTHER" } }, pair] });
  };
  const price = await worker.fetch(new Request(priceUrl), env, context);
  assert.equal(price.status, 200);
  assert.deepEqual(await price.json(), { priceUsd: 0.000089123 });
  assert.equal(price.headers.get("cache-control"), "public, max-age=30");

  // DexScreener refuses: GeckoTerminal supplies the FALQ mint price.
  globalThis.fetch = async (url) => String(url).includes("geckoterminal")
    ? Response.json({ data: { attributes: { token_prices: { Fp2Gh2eG6LzEdmVUhdi9abSSmW3tfMmtgJmJgcj2pump: "0.00005" } } } })
    : new Response("forbidden", { status: 403 });
  const fallback = await worker.fetch(new Request(priceUrl), env, context);
  assert.equal(fallback.status, 200);
  assert.deepEqual(await fallback.json(), { priceUsd: 0.00005 });

  globalThis.fetch = async () => Response.json({ pairs: [{ ...pair, priceUsd: null }] });
  const unavailable = await worker.fetch(new Request(priceUrl), env, context);
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get("cache-control"), "no-store");

  const rejected = await worker.fetch(new Request(priceUrl, { method: "POST" }), env, context);
  assert.equal(rejected.status, 405);
  assert.equal(rejected.headers.get("allow"), "GET");
  console.log("/api/falq-price — pair, cache, unavailable price and GET-only behavior");
} finally {
  globalThis.fetch = fetchUpstream;
}

if (process.env.FALQON_TEST_SWAP_PREVIEW === "1") {
  const url = "https://falqon.invalid/api/swap/quote";
  const getQuote = (params, init) => worker.fetch(new Request(`${url}?${params}`, init), env, context);
  const good = "direction=sol-falq&amount=10000000&slippage=50";
  const invalid = "direction=sol-falq&amount=18446744073709551616&slippage=50";
  assert.equal((await getQuote(good, { method: "POST" })).status, 405);
  assert.equal((await getQuote(invalid)).status, 400);
  try {
    globalThis.fetch = async (input) => {
      const query = new URL(input);
      assert.equal(query.origin + query.pathname, "https://api.jup.ag/swap/v2/build");
      assert.equal(query.searchParams.get("amount"), "10000000");
      assert.equal(query.searchParams.get("slippageBps"), "50");
      return Response.json({
        inputMint: query.searchParams.get("inputMint"), outputMint: query.searchParams.get("outputMint"),
        inAmount: "10000000", outAmount: "54321", otherAmountThreshold: "54049",
        swapInstruction: { data: "not returned to the quote client" },
      });
    };
    const reply = await getQuote(good);
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), { outAmount: "54321", minOut: "54049" });
    globalThis.fetch = async () => Response.json({ error: "No routes found" }, { status: 400 });
    assert.equal((await getQuote(good)).status, 422);
    globalThis.fetch = async () => Response.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": "0.001" } });
    assert.equal((await getQuote(good)).status, 503);
    console.log("/api/swap/quote — read-only response, amount validation and upstream errors");
  } finally {
    globalThis.fetch = fetchUpstream;
  }
}
