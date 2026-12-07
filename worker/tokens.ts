// Token metadata for the swap picker, proxied so the wallet page never talks to third parties directly (CSP).
// GET /api/tokens/search?query=<symbol | name | mint>  → [{ mint, symbol, name, decimals, icon, tokenProgram, verified }]
// GET /api/tokens/icon?src=<https://static.datapi.jup.ag/...>  → the image (Jupiter's icon host only)
const SEARCH = "https://lite-api.jup.ag/tokens/v2/search";
const SEARCH_PRO = "https://api.jup.ag/tokens/v2/search";
const ICON_HOST = "static.datapi.jup.ag";
const json = (body: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": cache } });

export type TokenInfo = { mint: string; symbol: string; name: string; decimals: number; icon: string | null; tokenProgram: string; verified: boolean; price: number | null };

export async function searchTokens(query: string, apiKey?: string): Promise<TokenInfo[]> {
  const url = `${apiKey ? SEARCH_PRO : SEARCH}?query=${encodeURIComponent(query)}`;
  const reply = await fetch(url, { headers: apiKey ? { "x-api-key": apiKey } : undefined, signal: AbortSignal.timeout(6000) });
  if (!reply.ok) throw new Error("unavailable");
  const data = await reply.json() as Array<{ id: string; symbol: string; name: string; decimals: number; icon?: string; tokenProgram: string; isVerified?: boolean; usdPrice?: number }>;
  return data.slice(0, 20).filter((t) => typeof t.id === "string" && Number.isInteger(t.decimals)).map((t) => ({
    mint: t.id, symbol: String(t.symbol).slice(0, 16), name: String(t.name).slice(0, 48), decimals: t.decimals,
    icon: t.icon && new URL(t.icon).host === ICON_HOST ? `/api/tokens/icon?src=${encodeURIComponent(t.icon)}` : null,
    tokenProgram: t.tokenProgram, verified: Boolean(t.isVerified), price: Number.isFinite(t.usdPrice) ? Number(t.usdPrice) : null,
  }));
}

export async function handleTokens(request: Request, env: { JUPITER_API_KEY?: string }): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  const url = new URL(request.url);
  if (url.pathname === "/api/tokens/icon") {
    let src: URL;
    try { src = new URL(url.searchParams.get("src") ?? ""); } catch { return new Response(null, { status: 400 }); }
    if (src.protocol !== "https:" || src.host !== ICON_HOST) return new Response(null, { status: 400 });
    const reply = await fetch(src.toString(), { cf: { cacheEverything: true, cacheTtl: 86_400 }, signal: AbortSignal.timeout(6000) } as RequestInit);
    const type = reply.headers.get("content-type") ?? "";
    const size = Number(reply.headers.get("content-length") ?? "0");
    if (!reply.ok || !/^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(type) || size > 300_000) return new Response(null, { status: 404 });
    return new Response(reply.body, { headers: { "content-type": type, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" } });
  }
  // GET /api/tokens/info?ids=<mint,mint,...> -> { mint: { symbol, name, icon, price } } (at most 20 mints; unknown mints omitted)
  if (url.pathname === "/api/tokens/info") {
    const ids = (url.searchParams.get("ids") ?? "").split(",").filter((id) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(id)).slice(0, 20);
    if (!ids.length) return json({});
    try {
      const found = await searchTokens(ids.join(","), env.JUPITER_API_KEY);
      return json(Object.fromEntries(found.filter((t) => ids.includes(t.mint))
        .map((t) => [t.mint, { symbol: t.symbol, name: t.name, icon: t.icon, price: t.price }])), 200, "public, max-age=60");
    } catch { return json({ error: "Token details are unavailable right now." }, 503); }
  }
  // GET /api/tokens/prices?ids=<mint,mint,...> -> { mint: usdPrice } (at most 20 mints)
  if (url.pathname === "/api/tokens/prices") {
    const ids = (url.searchParams.get("ids") ?? "").split(",").filter((id) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(id)).slice(0, 20);
    if (!ids.length) return json({});
    try {
      const reply = await fetch(`${env.JUPITER_API_KEY ? "https://api.jup.ag" : "https://lite-api.jup.ag"}/price/v3?ids=${ids.join(",")}`,
        { headers: env.JUPITER_API_KEY ? { "x-api-key": env.JUPITER_API_KEY } : undefined, signal: AbortSignal.timeout(6000) });
      if (!reply.ok) throw new Error("unavailable");
      const data = await reply.json() as Record<string, { usdPrice?: number } | null>;
      return json(Object.fromEntries(ids.map((id) => [id, Number.isFinite(data[id]?.usdPrice) ? Number(data[id]!.usdPrice) : null])), 200, "public, max-age=30");
    } catch { return json({ error: "Prices are unavailable right now." }, 503); }
  }
  const query = (url.searchParams.get("query") ?? "").trim();
  if (query.length < 1 || query.length > 64) return json({ error: "Enter a token name or address." }, 400);
  try { return json(await searchTokens(query, env.JUPITER_API_KEY), 200, "public, max-age=60"); }
  catch { return json({ error: "Token search is unavailable right now." }, 503); }
}
