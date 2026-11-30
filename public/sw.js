/* Aeonira service worker. Cache name is tied to the art version so updates apply. */
const ART_VERSION = "__ART_VERSION__";
const GAME_VERSION = "__GAME_VERSION__";
const CACHE = "aeonira-" + GAME_VERSION + "-" + "__CACHE_VERSION__";
const SHELL = [
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/art/title.webp?v=" + ART_VERSION,
  "/art/emblem.webp?v=" + ART_VERSION,
  "/art/item_premium_currency.webp?v=" + ART_VERSION,
  "/art/home_plaza.webp?v=" + ART_VERSION
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map((url) => cache.add(url).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

function isAuthApi(url) {
  return url.pathname === "/api/auth" || url.pathname.startsWith("/api/auth/");
}

function isAdminApi(url) {
  return url.pathname === "/api/admin" || url.pathname.startsWith("/api/admin/") || url.pathname === "/api/announcements";
}

function isVersionApi(url) {
  return url.pathname === "/api/version" || url.pathname === "/health";
}

function isApi(url) {
  return url.pathname === "/api" || url.pathname.startsWith("/api/") || url.pathname === "/health";
}

function isHtml(url, request) {
  if (request.mode === "navigate") return true;
  const p = url.pathname;
  return p === "/" || p === "/play" || p === "/play/" || p === "/game" || p === "/play/index.html" || p === "/admin" || p === "/admin/";
}

async function networkFirst(request, { cacheable = true } = {}) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (cacheable && res && res.ok && request.method === "GET") {
      cache.put(request, res.clone());
    }
    return res;
  } catch (err) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res && res.ok) cache.put(request, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isAuthApi(url) || isAdminApi(url) || isVersionApi(url)) {
    event.respondWith(fetch(request));
    return;
  }
  if (isApi(url)) {
    event.respondWith(networkFirst(request, { cacheable: true }));
    return;
  }
  if (isHtml(url, request)) {
    // Never cache the app shell HTML so updates are not stuck.
    event.respondWith(fetch(request).catch(() => caches.match("/")));
    return;
  }
  if (url.pathname === "/sw.js" || url.pathname === "/manifest.webmanifest") {
    event.respondWith(networkFirst(request, { cacheable: false }));
    return;
  }
  event.respondWith(cacheFirst(request));
});
