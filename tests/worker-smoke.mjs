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
  if (path === "/") assert.match(html, /aria-label="Wallet authorization comparison"/);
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
