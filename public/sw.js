/* Skyumbra service worker.
   Art lives in a cache keyed only by ART_VERSION, so a game update does not
   wipe downloaded images. The shell cache is small and may change per build. */
const ART_VERSION = "__ART_VERSION__";
const GAME_VERSION = "__GAME_VERSION__";
const CACHE_VERSION = "__CACHE_VERSION__";
const ART_CACHE = "aeonira-art-" + ART_VERSION;
const SHELL_CACHE = "aeonira-shell-" + GAME_VERSION + "-" + CACHE_VERSION;

// Иконки с ?v=N: при смене картинки увеличь N здесь, в manifest.webmanifest, shell.html и index.html,
// иначе iPhone и браузер возьмут старую иконку из памяти.
const SHELL = [
  "/manifest.webmanifest",
  "/icons/icon-192.png?v=2",
  "/icons/icon-512.png?v=2",
  "/icons/apple-touch-icon.png?v=2"
];
const PRECACHE_ART = [
  "/art/title.webp?v=" + ART_VERSION,
  "/art/emblem.webp?v=" + ART_VERSION,
  "/art/item_premium_currency.webp?v=" + ART_VERSION,
  "/art/ui_etherit_frame.webp?v=" + ART_VERSION,
  "/art/ui_etherit_plus.webp?v=" + ART_VERSION,
  "/art/home_plaza.webp?v=" + ART_VERSION,
  "/art/create_sanctum.webp?v=" + ART_VERSION,
  "/art/create_pedestal.webp?v=" + ART_VERSION,
  "/art/hero_wardrobe.webp?v=" + ART_VERSION,
  "/art/nav_home.webp?v=" + ART_VERSION,
  "/art/nav_pantheon.webp?v=" + ART_VERSION,
  "/art/nav_backpack.webp?v=" + ART_VERSION,
  "/art/nav_chat.webp?v=" + ART_VERSION
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await Promise.all(SHELL.map((url) => shell.add(url).catch(() => {})));
    const art = await caches.open(ART_CACHE);
    await Promise.all(PRECACHE_ART.map((url) => art.add(url).catch(() => {})));
    // First visit: take over so art can be cached. Updates wait for «Обновить».
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => {
      if (k === ART_CACHE || k === SHELL_CACHE) return Promise.resolve();
      if (k.startsWith("aeonira-art-") || k.startsWith("aeonira-shell-") || k.startsWith("aeonira-")) {
        return caches.delete(k);
      }
      return Promise.resolve();
    }));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  const data = event.data;
  const type = data && typeof data === "object" ? data.type : data;
  if (type === "SKIP_WAITING") self.skipWaiting();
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

function isArt(url) {
  return url.pathname === "/art" || url.pathname.startsWith("/art/");
}

// Музыка с ?v= не меняется по одному адресу, поэтому живёт в кэше картинок и не качается заново.
function isMusic(url) {
  return url.pathname.startsWith("/music/") && url.pathname.endsWith(".mp3") && url.searchParams.has("v");
}

async function networkFirst(request, cacheName, { cacheable = true } = {}) {
  const cache = await caches.open(cacheName);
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

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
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

  // Always bypass the SW cache for version checks and auth.
  if (isAuthApi(url) || isAdminApi(url) || isVersionApi(url)) {
    event.respondWith(fetch(request, { cache: "no-store" }));
    return;
  }
  if (isApi(url)) {
    event.respondWith(networkFirst(request, SHELL_CACHE, { cacheable: true }));
    return;
  }
  if (isHtml(url, request)) {
    event.respondWith(fetch(request, { cache: "no-store" }).catch(() => caches.match("/")));
    return;
  }
  if (url.pathname === "/sw.js" || url.pathname === "/manifest.webmanifest") {
    event.respondWith(networkFirst(request, SHELL_CACHE, { cacheable: false }));
    return;
  }
  if (isArt(url) || isMusic(url)) {
    event.respondWith(cacheFirst(request, ART_CACHE));
    return;
  }
  event.respondWith(cacheFirst(request, SHELL_CACHE));
});
