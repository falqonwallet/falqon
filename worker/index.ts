import handler from "vinext/server/fetch-handler";
import { deployment, falqMarket, swapPreview } from "../packages/config";
import { handleFalqPrice } from "./falq-price";
import { handlePrice, handleRelay, handleRpc, relayerPublicKey, type RelayEnv } from "./relay";
import { handleTokens } from "./tokens";
import { handleSwapQuote } from "./swap-quote";
import { handleSwapBuild } from "./swap";
import { handleNfts } from "./nfts";

// Cloudflare Workers global (absent in plain Node, e.g. the smoke test).
declare const HTMLRewriter: {
  new (): { on(selector: string, handlers: { element(element: { setAttribute(name: string, value: string): void }): void }): { transform(response: Response): Response } };
};

const local = deployment.cluster === "Local validator" ? " http://127.0.0.1:8899 ws://127.0.0.1:8900" : "";

const policy = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self' ${deployment.rpc} ${deployment.rpc.replace("https://", "wss://")}${local}`,
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "worker-src 'self'",
  "manifest-src 'self'",
].join("; ");

export default {
  async fetch(...args: Parameters<typeof handler.fetch>) {
    const url = new URL(args[0].url);
    // /technology was merged into the homepage; keep old links working.
    const response = url.pathname.replace(/\/$/, "") === "/technology"
      ? new Response(null, { status: 301, headers: { Location: "/#technology" } })
      // Staking lives on its own origin (separate wallet-connection scripts); keep a short link here.
      : url.pathname.replace(/\/$/, "") === "/stake"
        ? new Response(null, { status: 302, headers: { Location: "https://stake.falqonwallet.com" } })
      : url.pathname === "/api/relay"
        ? await handleRelay(args[0] as Request, (args[1] ?? {}) as RelayEnv)
        : url.pathname === "/api/rpc"
          ? await handleRpc(args[0] as Request, (args[1] ?? {}) as RelayEnv)
          : url.pathname === "/api/price"
            ? await handlePrice()
          : url.pathname === "/api/swap/build" && swapPreview
            ? await handleSwapBuild(args[0] as Request, (args[1] ?? {}) as RelayEnv, relayerPublicKey((args[1] ?? {}) as RelayEnv))
          : url.pathname === "/api/nfts" || url.pathname === "/api/nfts/image"
            ? await handleNfts(args[0] as Request, (args[1] ?? {}) as RelayEnv)
          : url.pathname.startsWith("/api/tokens/") && swapPreview
            ? await handleTokens(args[0] as Request, (args[1] ?? {}) as RelayEnv)
          : url.pathname === "/api/swap/quote" && swapPreview
            ? await handleSwapQuote(args[0] as Request, (args[1] ?? {}) as { JUPITER_API_KEY?: string })
          : url.pathname === falqMarket.pricePath
            ? await handleFalqPrice(args[0] as Request, (args[1] ?? {}) as RelayEnv)
            : await handler.fetch(...args);
    // Set <html lang="en"> here: a custom pages/_document breaks vinext dev script injection.
    const html = response.headers.get("content-type")?.includes("text/html") && typeof HTMLRewriter !== "undefined";
    const body = html
      ? new HTMLRewriter().on("html", { element(element) { element.setAttribute("lang", "en"); } }).transform(response)
      : response;
    const secured = new Response(body.body, response);
    secured.headers.set("Content-Security-Policy", policy);
    secured.headers.set("X-Content-Type-Options", "nosniff");
    secured.headers.set("Referrer-Policy", "no-referrer");
    secured.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    return secured;
  },
};
