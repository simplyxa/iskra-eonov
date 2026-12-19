// Общая обёртка страниц блога и форума: тёмная тема игры, SEO-теги, без JS-библиотек.
export const SITE = { name: "Skyumbra", tagline: "Текстовая RPG в браузере", locale: "ru_RU" };

export function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function baseUrl(req) {
  const env = process.env.SITE_URL;
  if (env) return String(env).replace(/\/+$/, "");
  const host = String((req && req.headers && (req.headers["x-forwarded-host"] || req.headers.host)) || "localhost");
  const proto = String((req && req.headers && req.headers["x-forwarded-proto"]) || (/^localhost|^127\./.test(host) ? "http" : "https")).split(",")[0];
  return `${proto}://${host}`;
}

export function playUrl(campaign, medium) {
  const q = new URLSearchParams({ utm_source: medium || "blog", utm_medium: "site", utm_campaign: campaign || "home" });
  return "/?" + q.toString();
}

const CSS = `
:root{color-scheme:dark;--bg:#071014;--panel:#0d1b21;--line:#1d3640;--text:#d7e4e8;--dim:#8aa3ab;--accent:#5fe3f0;--gold:#d9a441}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:radial-gradient(ellipse at 50% -10%,#10303a 0%,var(--bg) 55%);color:var(--text);font:16px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;min-height:100vh}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:760px;margin:0 auto;padding:0 16px}
header.top{border-bottom:1px solid var(--line);background:#06100fcc;position:sticky;top:0;z-index:5;backdrop-filter:blur(6px)}
header.top .wrap{display:flex;align-items:center;gap:14px;height:54px}
.brand{font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--gold)}
nav.main{display:flex;gap:14px;margin-left:auto;font-size:15px}
.play-btn{display:inline-block;background:linear-gradient(#e0b04e,#b8862a);color:#1a1205;font-weight:800;padding:10px 18px;border-radius:10px;text-decoration:none!important}
.play-btn.small{padding:6px 12px;font-size:14px}
main{padding:26px 0 60px}
h1{font-size:28px;line-height:1.25;margin:.2em 0 .5em}h2{font-size:21px;margin:1.6em 0 .5em;color:#eaf6f8}h3{font-size:17px;margin:1.3em 0 .4em}
p{margin:.8em 0}ul,ol{padding-left:22px}li{margin:.3em 0}
.meta{color:var(--dim);font-size:14px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin:12px 0}
.card h2,.card h3{margin:.1em 0 .3em}
.tags span{display:inline-block;border:1px solid var(--line);border-radius:20px;padding:1px 10px;margin:2px 4px 2px 0;font-size:13px;color:var(--dim)}
.cta{background:linear-gradient(135deg,#102a32,#0b1a20);border:1px solid #2a5058;border-radius:14px;padding:18px;margin:28px 0;text-align:center}
.cta p{margin:.2em 0 .8em}
footer{border-top:1px solid var(--line);padding:22px 0;color:var(--dim);font-size:14px}
.legal-foot{margin-top:12px;text-align:center;font-size:13px;line-height:1.8}
.legal h1{margin-bottom:4px}.legal-upd{color:var(--dim);font-size:13px;margin-top:0}.legal h2{font-size:18px;margin:22px 0 8px}.legal li{margin:4px 0}.legal-card{border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:14px 0}
.crumbs{font-size:14px;color:var(--dim);margin-bottom:8px}
table.list{width:100%;border-collapse:collapse}table.list td{padding:10px 6px;border-bottom:1px solid var(--line);vertical-align:top}
.post{border-bottom:1px solid var(--line);padding:12px 0}.post .who{font-weight:700;display:flex;align-items:center;gap:8px;flex-wrap:wrap}.post .who .meta{font-weight:400}.ava{width:30px;height:30px;flex:none;display:inline-block;overflow:hidden;border-radius:50%;box-shadow:0 0 0 1.5px #c9a24a,0 0 7px rgba(90,210,220,.35);background:#0a1418}.ava img{display:block;width:100%;height:100%;object-fit:cover;transform:scale(1.32);transform-origin:50% 36%}.ava.pf-ether{box-shadow:0 0 0 2px #4fe0d6,0 0 8px rgba(79,224,214,.65)}.ava.pf-ember{box-shadow:0 0 0 2px #ff8a3a,0 0 9px rgba(255,100,30,.75)}.ava.pf-gem{box-shadow:0 0 0 2px #e0405a,0 0 0 3.5px #4a7dff,0 0 8px rgba(176,108,255,.6)}.ava.pf-arena_bronze{box-shadow:0 0 0 2.5px #b87333,0 0 6px rgba(184,115,51,.6)}.ava.pf-arena_silver{box-shadow:0 0 0 2.5px #d8e2ea,0 0 7px rgba(200,220,235,.65)}.ava.pf-arena_gold{box-shadow:0 0 0 2.5px #ffd15c,0 0 9px rgba(255,200,60,.75)}.ava.pf-arena_champion{box-shadow:0 0 0 2.5px #ffd15c,0 0 0 4px #ff5a3c,0 0 10px rgba(255,190,60,.9)}.ava.pf-raid_kronos{box-shadow:0 0 0 2.5px #b06cff,0 0 0 4px #ffd15c,0 0 10px rgba(176,108,255,.9)}.ava.pf-newyear{box-shadow:0 0 0 2.5px #2f8a4a,0 0 0 4px #e04040,0 0 9px rgba(255,220,140,.5)}.post .body{white-space:pre-wrap;word-wrap:break-word;margin:.4em 0}
textarea,input[type=text]{width:100%;background:#08141a;color:var(--text);border:1px solid var(--line);border-radius:10px;padding:10px;font:inherit}
textarea{min-height:110px}
button.btn{background:#123038;border:1px solid #2a5058;color:var(--accent);border-radius:10px;padding:10px 16px;font:inherit;font-weight:700;cursor:pointer}
button.link{background:none;border:0;color:var(--dim);cursor:pointer;font:inherit;font-size:13px;padding:0}
.note{color:var(--dim);font-size:14px}.err{color:#ff8a80}
.pager{display:flex;gap:10px;margin:18px 0}
`;

export function layout(req, { title, description, path, body, type, jsonld, noindex, image, extraHead }) {
  const base = baseUrl(req);
  const url = base + (path || "/");
  const t = title ? `${title} — ${SITE.name}` : `${SITE.name} — ${SITE.tagline}`;
  const d = description || "Skyumbra — текстовая RPG в браузере: пробуждение бессмертного, бои, снаряжение, Пантеоны и мировой босс. Играть бесплатно.";
  const img = image ? base + image : base + "/art/title.webp";
  return `<!doctype html>
<html lang="ru"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t)}</title>
<meta name="description" content="${esc(d)}">
<link rel="canonical" href="${esc(url)}">
${noindex ? '<meta name="robots" content="noindex,follow">' : '<meta name="robots" content="index,follow,max-image-preview:large">'}
<meta property="og:site_name" content="${SITE.name}">
<meta property="og:locale" content="${SITE.locale}">
<meta property="og:type" content="${type || "website"}">
<meta property="og:title" content="${esc(t)}">
<meta property="og:description" content="${esc(d)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(img)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#071014">
<link rel="alternate" type="application/rss+xml" title="Блог Skyumbra" href="/blog/feed.xml">
<style>${CSS}</style>
${extraHead || ""}
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, "\\u003c")}</script>` : ""}
</head><body>
<header class="top"><div class="wrap">
<a class="brand" href="/blog">Skyumbra</a>
<nav class="main"><a href="/blog">Блог</a><a href="/forum">Форум</a></nav>
<a class="play-btn small" href="${playUrl("header", "site")}">Играть</a>
</div></header>
<main><div class="wrap">
${body}
</div></main>
<footer><div class="wrap">Skyumbra — текстовая RPG в браузере. <a href="${playUrl("footer", "site")}">Играть бесплатно</a> · <a href="/blog">Блог</a> · <a href="/forum">Форум</a>
<div class="legal-foot">© 2026 Skyumbra · 18+<br><a href="/terms">Соглашение</a> | <a href="/privacy">Политика конфиденциальности</a> | <a href="/contacts">Контакты</a></div></div></footer>
</body></html>`;
}

export function sendPage(req, res, status, html, cache) {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": cache || "public, max-age=300",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(html);
}

export function sendText(req, res, status, type, text, cache) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": cache || "public, max-age=3600", "X-Content-Type-Options": "nosniff" });
  res.end(text);
}
