// Collectibles for the wallet's Collectibles tab, read through the relay RPC's DAS API, so the wallet page
// never talks to third parties and the RPC key stays server-side.
// GET /api/nfts?owner=<vault>         → { items: [{ id, name, image, collection, collectionName, standard, sendable }] }
// GET /api/nfts/image?src=<cdn url>   → the image (the RPC provider's image CDN, FALQON_IMAGE_CDN; ≤ 2 MB)
import { PublicKey } from "@solana/web3.js";
import { deployment } from "../packages/config";

// Fallback when the CDN cannot fetch an image: the original, but only from common NFT storage hosts.
const STORAGE_HOSTS = [/^ipfs\.io$/, /\.ipfs\.w3s\.link$/, /^w3s\.link$/, /\.ipfs\.dweb\.link$/, /^nftstorage\.link$/, /\.ipfs\.nftstorage\.link$/,
  /^gateway\.pinata\.cloud$/, /\.mypinata\.cloud$/, /^arweave\.net$/, /\.arweave\.net$/, /^gateway\.irys\.xyz$/, /^falqonwallet\.com$/];
type NftEnv = { FALQON_RELAY_RPC?: string; FALQON_IMAGE_CDN?: string };
const allowed = (url: URL, hosts: RegExp[]) => url.protocol === "https:" && hosts.some((h) => h.test(url.host));
const json = (body: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": cache } });

type DasAsset = {
  id: string; interface: string; burnt?: boolean;
  content?: { metadata?: { name?: string; symbol?: string }; files?: { cdn_uri?: string; mime?: string }[]; links?: { image?: string } };
  grouping?: { group_key: string; group_value: string }[];
  ownership?: { frozen?: boolean }; compression?: { compressed?: boolean };
};

async function das<T>(rpc: string, method: string, params: unknown): Promise<T> {
  const reply = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(8000) });
  const data = await reply.json() as { result?: T; error?: unknown };
  if (!reply.ok || !data.result) throw new Error("unavailable");
  return data.result;
}

const image = (asset: DasAsset, cdnHost: string) => {
  const cdn = asset.content?.files?.find((f) => f.cdn_uri && (!f.mime || f.mime.startsWith("image/")))?.cdn_uri;
  const original = asset.content?.links?.image;
  try {
    if (!cdnHost || !cdn || new URL(cdn).host !== cdnHost) return null;
    // Ask the CDN for a wallet-sized copy (originals are often several MB).
    const sized = cdn.replace("/cdn-cgi/image//", "/cdn-cgi/image/width=640,quality=85,format=webp/");
    const alt = original && allowed(new URL(original), STORAGE_HOSTS) ? `&alt=${encodeURIComponent(original)}` : "";
    return `/api/nfts/image?src=${encodeURIComponent(sized)}${alt}`;
  } catch { return null; }
};
async function fetchImage(url: string) {
  const reply = await fetch(url, { cf: { cacheEverything: true, cacheTtl: 86_400 }, signal: AbortSignal.timeout(8000) } as RequestInit).catch(() => null);
  const type = reply?.headers.get("content-type") ?? "";
  const size = Number(reply?.headers.get("content-length") ?? "0");
  return reply && reply.ok && /^image\/(png|jpeg|webp|gif|avif)$/.test(type) && size <= 2_000_000 ? { reply, type } : null;
}
/** What the wallet can move today: uncompressed, unfrozen Metaplex Core assets (vault instruction 6). */
const standard = (asset: DasAsset) =>
  asset.interface === "MplCoreAsset" ? "Metaplex Core"
    : asset.interface === "ProgrammableNFT" ? "Programmable NFT"
      : asset.compression?.compressed ? "Compressed NFT" : "NFT";

export async function handleNfts(request: Request, env: NftEnv): Promise<Response> {
  const cdnHost = env.FALQON_IMAGE_CDN ?? "";
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  const url = new URL(request.url);
  if (url.pathname === "/api/nfts/image") {
    let src: URL, alt: URL | null = null;
    try { src = new URL(url.searchParams.get("src") ?? ""); } catch { return new Response(null, { status: 400 }); }
    try { alt = url.searchParams.get("alt") ? new URL(url.searchParams.get("alt")!) : null; } catch { alt = null; }
    if (!cdnHost || src.protocol !== "https:" || src.host !== cdnHost) return new Response(null, { status: 400 });
    const got = await fetchImage(src.toString()) ?? (alt && allowed(alt, STORAGE_HOSTS) ? await fetchImage(alt.toString()) : null);
    if (!got) return new Response(null, { status: 404 });
    return new Response(got.reply.body, { headers: { "content-type": got.type, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" } });
  }
  const rpc = env.FALQON_RELAY_RPC;
  if (!rpc) return json({ error: "Collectibles are not available right now." }, 503);
  let owner: PublicKey;
  try { owner = new PublicKey(url.searchParams.get("owner") ?? ""); } catch { return json({ error: "Invalid address." }, 400); }
  if (!deployment.enabled) return json({ items: [] });
  try {
    const page = await das<{ items: DasAsset[] }>(rpc, "getAssetsByOwner", {
      ownerAddress: owner.toBase58(), page: 1, limit: 100, displayOptions: { showFungible: false, showUnverifiedCollections: true },
    });
    const items = page.items.filter((a) => !a.burnt && a.interface !== "FungibleToken" && a.interface !== "FungibleAsset");
    // Collection names, one batch call for the distinct collections shown.
    const collections = [...new Set(items.map((a) => a.grouping?.find((g) => g.group_key === "collection")?.group_value).filter(Boolean))] as string[];
    const names = new Map<string, string>();
    if (collections.length) {
      const found = await das<(DasAsset | null)[]>(rpc, "getAssetBatch", { ids: collections.slice(0, 50) }).catch(() => []);
      for (const c of found) if (c?.content?.metadata?.name) names.set(c.id, c.content.metadata.name.slice(0, 48));
    }
    return json({
      items: items.map((a) => {
        const collection = a.grouping?.find((g) => g.group_key === "collection")?.group_value ?? null;
        return {
          id: a.id, name: (a.content?.metadata?.name || "Untitled").slice(0, 64), image: image(a, cdnHost),
          collection, collectionName: collection ? names.get(collection) ?? null : null, standard: standard(a),
          sendable: a.interface === "MplCoreAsset" && !a.compression?.compressed && !a.ownership?.frozen,
        };
      }),
    }, 200, "private, max-age=15");
  } catch { return json({ error: "Collectibles are unavailable right now." }, 503); }
}
