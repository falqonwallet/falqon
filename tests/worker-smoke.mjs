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
  for (const [script] of html.matchAll(/<script\b[^>]*>/g)) {
    assert.match(script, /\bsrc=|\btype="application\/json"/, "CSP disallows an executable inline script");
  }
  if (path === "/") assert.match(html, /aria-label="Wallet authorization comparison"/);
  console.log(`${path} — served by the built worker module`);
}
