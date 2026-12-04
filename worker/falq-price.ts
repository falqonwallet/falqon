import { falqMarket } from "../packages/config";

export async function handleFalqPrice(request: Request): Promise<Response> {
  if (request.method !== "GET") {
    return new Response(null, { status: 405, headers: { Allow: "GET" } });
  }

  try {
    const options = {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
      cf: { cacheEverything: true, cacheTtlByStatus: { "200": falqMarket.refreshSeconds, "300-599": -1 } },
    };
    const upstream = await fetch(falqMarket.feedUrl, options);
    if (!upstream.ok) throw new Error("Price feed unavailable");
    const data = await upstream.json() as {
      pairs?: Array<{ chainId: string; pairAddress: string; baseToken?: { symbol?: string }; priceUsd?: string | null }> | null;
    };
    const pair = data.pairs?.find((item) =>
      `${item.chainId}/${item.pairAddress.toLowerCase()}` === falqMarket.pairPath
      && item.baseToken?.symbol?.toUpperCase() === falqMarket.ticker,
    );
    const priceUsd = Number(pair?.priceUsd);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) throw new Error("Invalid pair price");

    return Response.json({ priceUsd }, {
      headers: { "Cache-Control": `public, max-age=${falqMarket.refreshSeconds}` },
    });
  } catch {
    return Response.json({ error: "Price unavailable" }, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
