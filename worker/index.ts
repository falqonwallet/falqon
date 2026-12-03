import handler from "vinext/server/fetch-handler";
import { deployment } from "../packages/config";
import { handleRelay, handleRpc, type RelayEnv } from "./relay";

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
].join("; ");

export default {
  async fetch(...args: Parameters<typeof handler.fetch>) {
    const url = new URL(args[0].url);
    // /technology was merged into the homepage; keep old links working.
    const response = url.pathname.replace(/\/$/, "") === "/technology"
      ? new Response(null, { status: 301, headers: { Location: "/#technology" } })
      : url.pathname === "/api/relay"
        ? await handleRelay(args[0] as Request, (args[1] ?? {}) as RelayEnv)
        : url.pathname === "/api/rpc"
          ? await handleRpc(args[0] as Request, (args[1] ?? {}) as RelayEnv)
        : await handler.fetch(...args);
    const secured = new Response(response.body, response);
    secured.headers.set("Content-Security-Policy", policy);
    secured.headers.set("X-Content-Type-Options", "nosniff");
    secured.headers.set("Referrer-Policy", "no-referrer");
    secured.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    return secured;
  },
};
