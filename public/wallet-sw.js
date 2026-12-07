const offlineCache = "falqon-wallet-offline-v1";
const offlineShell = "/pwa/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(offlineCache).then((cache) => cache.addAll(
    [offlineShell, "/pwa/offline.css"].map((path) => new Request(path, { cache: "reload" })),
  )));
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname === "/pwa/offline.css" && event.request.destination === "style") {
    event.respondWith(caches.open(offlineCache).then(async (cache) => (await cache.match("/pwa/offline.css")) ?? fetch(event.request)));
    return;
  }
  if (event.request.mode !== "navigate" ||
      !["/wallet", "/wallet/"].includes(url.pathname)) return;

  event.respondWith(fetch(event.request).catch(async () => {
    const cache = await caches.open(offlineCache);
    return (await cache.match(offlineShell)) ?? Response.error();
  }));
});
