import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

test("PWA has a wallet launch URL, correctly sized icons and Android association", () => {
  const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));
  const [link] = JSON.parse(readFileSync("public/.well-known/assetlinks.json", "utf8"));
  assert.equal(manifest.start_url, "/wallet");
  assert.equal(manifest.theme_color, "#090909");
  assert.equal(manifest.display, "standalone");
  assert.equal(link.target.package_name, "com.falqonwallet.wallet");
  assert.deepEqual(link.relation, ["delegate_permission/common.handle_all_urls"]);
  assert.match(link.target.sha256_cert_fingerprints[0], /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/);
  for (const { sizes, src } of manifest.icons) {
    const png = readFileSync(`public${src}`);
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes);
  }
});

test("wallet service worker caches only the offline page and stylesheet", async () => {
  const origin = "https://falqonwallet.com";
  const offline = new Response("offline shell");
  const network = new Response("live wallet");
  const assets: string[] = [];
  let online = true;
  type WorkerEvent = {
    request?: Record<string, string>;
    waitUntil?: (promise: Promise<unknown>) => void;
    respondWith?: (promise: Promise<Response>) => void;
  };
  const listeners = new Map<string, (event: WorkerEvent) => void>();
  runInNewContext(readFileSync("public/wallet-sw.js", "utf8"), {
    Response, URL,
    Request: class {
      readonly url: string;
      constructor(url: string) { this.url = url; }
    },
    self: { location: { origin }, addEventListener: listeners.set.bind(listeners) },
    caches: { open: async () => ({
      addAll: async (requests: { url: string }[]) => assets.push(...requests.map(({ url }) => url)),
      match: async (path: string) => path === "/pwa/offline.html" ? offline : undefined,
    }) },
    fetch: async () => {
      if (!online) throw new Error("Offline");
      return network;
    },
  });
  let install: Promise<unknown> | undefined;
  listeners.get("install")!({ waitUntil: (promise) => { install = promise; } });
  await install;
  assert.deepEqual(assets, ["/pwa/offline.html", "/pwa/offline.css"]);

  function request(path: string, mode = "navigate", method = "GET") {
    let response: Promise<Response> | undefined;
    listeners.get("fetch")!({
      request: { url: new URL(path, origin).href, method, mode },
      respondWith: (promise) => { response = promise; },
    });
    return response;
  }
  assert.equal(await request("/wallet"), network);
  online = false;
  assert.equal(await request("/wallet/"), offline);
  assert.equal(request("/wallet", "cors"), undefined);
  assert.equal(request("/wallet", "navigate", "POST"), undefined);
  assert.equal(request("/wallet-history"), undefined);
  assert.equal(request("/api/rpc", "cors", "POST"), undefined);
  assert.equal(request("/api/relay"), undefined);
  assert.equal(request("https://api.mainnet-beta.solana.com/wallet"), undefined);
});
