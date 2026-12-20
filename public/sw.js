/* Skyumbra service worker.
   Art lives in a cache keyed only by ART_VERSION, so a game update does not
   wipe downloaded images. The shell cache is small and may change per build. */
const ART_VERSION = "__ART_VERSION__";
const GAME_VERSION = "__GAME_VERSION__";
const CACHE_VERSION = "__CACHE_VERSION__";
// Кэш арта один на все версии: у каждой картинки своя метка ?v=<хеш файла>,
// поэтому обновление игры докачивает только изменённые картинки.
const ART_CACHE = "skyumbra-art";
let ART_HASH = {};
try { ART_HASH = JSON.parse('__ART_HASH_JSON__'); } catch (e) { ART_HASH = {}; }
const artUrl = (n) => "/art/" + n + "?v=" + (ART_HASH[n] || ART_VERSION);
const SHELL_CACHE = "aeonira-shell-" + GAME_VERSION + "-" + CACHE_VERSION;

// Иконки с ?v=N: при смене картинки увеличь N здесь, в manifest.webmanifest, shell.html и index.html,
// иначе iPhone и браузер возьмут старую иконку из памяти.
const SHELL = [
  "/manifest.webmanifest",
  "/icons/icon-192.png?v=3",
  "/icons/icon-512.png?v=3",
  "/icons/apple-touch-icon.png?v=3"
];
const PRECACHE_ART = [
  artUrl("title.webp"),
  artUrl("emblem.webp"),
  artUrl("logo.webp"),
  artUrl("item_premium_currency.webp"),
  artUrl("ui_etherit_frame.webp"),
  artUrl("ui_etherit_plus.webp"),
  artUrl("home_plaza.webp"),
  artUrl("create_sanctum.webp"),
  artUrl("create_pedestal.webp"),
  artUrl("hero_wardrobe.webp"),
  artUrl("nav_home.webp"),
  artUrl("nav_pantheon.webp"),
  artUrl("nav_backpack.webp"),
  artUrl("nav_chat.webp")
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await Promise.all(SHELL.map((url) => shell.add(url).catch(() => {})));
    const art = await caches.open(ART_CACHE);
    await Promise.all(PRECACHE_ART.map((url) => art.add(url).catch(() => {})));
    // Новая версия воркера включается сразу: зависший старый воркер не должен держать игру.
    await self.skipWaiting();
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
    // убрать устаревшие версии картинок, у которых теперь другой хеш
    try {
      const art = await caches.open(ART_CACHE);
      const reqs = await art.keys();
      await Promise.all(reqs.map((r) => {
        const u = new URL(r.url);
        const n = u.pathname.replace("/art/", "");
        const v = u.searchParams.get("v");
        return ART_HASH[n] && v !== ART_HASH[n] ? art.delete(r) : Promise.resolve();
      }));
    } catch (e) { /* */ }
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

// Страница: всегда из сети; при сбое — повтор, затем понятная страница «нет связи», никогда не null.
async function navigateResponse(request) {
  for (let i = 0; i < 2; i += 1) {
    try {
      // не ждать вечно: на слабой сети запрос может зависнуть, и экран остаётся белым
      return await Promise.race([
        fetch(request),
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 15000)),
      ]);
    } catch (err) {
      if (i === 0) await new Promise((r) => setTimeout(r, 800));
    }
  }
  try {
    const hit = await caches.match(request, { ignoreSearch: true });
    if (hit) return hit;
  } catch (err) { /* */ }
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Skyumbra — нет связи</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1012;color:#d6dee0;font:16px system-ui,sans-serif;text-align:center}
b{display:block;font-size:1.3rem;color:#f0d48a;margin-bottom:.5rem}button{margin-top:1rem;padding:.7rem 1.4rem;border-radius:10px;border:1px solid #4fb3a8;background:#1d5a55;color:#fff;font-size:1rem}</style></head>
<body><div><b>Нет связи с сервером</b>Проверьте интернет и попробуйте ещё раз.<br><button onclick="location.reload()">Обновить</button></div></body></html>`;
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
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
    event.respondWith(navigateResponse(request));
    return;
  }
  if (url.pathname === "/sw.js" || url.pathname === "/manifest.webmanifest") {
    event.respondWith(networkFirst(request, SHELL_CACHE, { cacheable: false }));
    return;
  }
  if (isArt(url)) {
    event.respondWith(cacheFirst(request, ART_CACHE));
    return;
  }
  event.respondWith(cacheFirst(request, SHELL_CACHE));
});
