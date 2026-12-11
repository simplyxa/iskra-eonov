// Блог для поисковиков: статьи лежат в content/blog/*.md, страницы отдаются сервером. Из игры в блог ссылок нет, из блога — в игру.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { esc, baseUrl, layout, sendPage, sendText, playUrl } from "./site.js";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "content", "blog");

export function inline(t) {
  let s = esc(t);
  s = s.replace(/\[([^\]]+)\]\((\/[^)\s]*|https?:\/\/[^)\s]+)\)/g, (m, a, u) => `<a href="${u}"${u.startsWith("http") ? ' rel="nofollow noopener" target="_blank"' : ""}>${a}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  return s;
}

export function markdown(src) {
  const lines = String(src).replace(/\r/g, "").split("\n");
  const out = [];
  let para = [], list = null;
  const flushP = () => { if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = []; } };
  const flushL = () => { if (list) { out.push(`<${list.t}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.t}>`); list = null; } };
  for (const raw of lines) {
    const l = raw.trimEnd();
    let m;
    if (!l.trim()) { flushP(); flushL(); continue; }
    if ((m = /^(#{2,3})\s+(.*)$/.exec(l))) { flushP(); flushL(); const n = m[1].length; out.push(`<h${n}>${inline(m[2])}</h${n}>`); continue; }
    if ((m = /^[-*]\s+(.*)$/.exec(l))) { flushP(); if (!list || list.t !== "ul") { flushL(); list = { t: "ul", items: [] }; } list.items.push(m[1]); continue; }
    if ((m = /^\d+\.\s+(.*)$/.exec(l))) { flushP(); if (!list || list.t !== "ol") { flushL(); list = { t: "ol", items: [] }; } list.items.push(m[1]); continue; }
    if ((m = /^>\s?(.*)$/.exec(l))) { flushP(); flushL(); out.push(`<blockquote class="card">${inline(m[1])}</blockquote>`); continue; }
    flushL(); para.push(l.trim());
  }
  flushP(); flushL();
  return out.join("\n");
}

export function parsePost(file, text) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(String(text).replace(/\r/g, ""));
  if (!m) return null;
  const meta = {};
  for (const line of m[1].split("\n")) { const k = /^(\w+):\s*(.*)$/.exec(line); if (k) meta[k[1]] = k[2].trim(); }
  const slug = (meta.slug || file.replace(/^\d+-/, "").replace(/\.md$/, "")).toLowerCase();
  if (!meta.title || !meta.description || !/^[a-z0-9-]+$/.test(slug)) return null;
  const words = m[2].split(/\s+/).filter(Boolean).length;
  return {
    slug, title: meta.title, description: meta.description, date: meta.date || "2026-12-01", updated: meta.updated || meta.date || "2026-12-01",
    tags: (meta.tags || "").split(",").map((s) => s.trim()).filter(Boolean), html: markdown(m[2]), minutes: Math.max(1, Math.round(words / 180)),
  };
}

let cache = null;
export function loadPosts(force) {
  if (cache && !force) return cache;
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort(); } catch { files = []; }
  cache = files.map((f) => parsePost(f, fs.readFileSync(path.join(dir, f), "utf8"))).filter(Boolean).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return cache;
}

const fmtDate = (d) => { try { return new Date(d + "T00:00:00Z").toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }); } catch { return d; } };

function cta(slug) {
  return `<div class="cta"><p><strong>Skyumbra</strong> — текстовая RPG в браузере. Бесплатно, без установки.</p><p><a class="play-btn" href="${playUrl(slug, "blog")}">Играть в Skyumbra</a></p></div>`;
}

export function renderIndex(req) {
  const posts = loadPosts();
  const body = `<h1>Блог Skyumbra</h1>
<p class="meta">Гайды, разборы классов и новости текстовой RPG про бессмертных и парящий город.</p>
${posts.map((p) => `<article class="card"><h2><a href="/blog/${p.slug}">${esc(p.title)}</a></h2><div class="meta">${fmtDate(p.date)} · ${p.minutes} мин</div><p>${esc(p.description)}</p><div class="tags">${p.tags.map((t) => `<span>${esc(t)}</span>`).join("")}</div></article>`).join("\n")}
${cta("blog-index")}`;
  return layout(req, {
    title: "Блог", path: "/blog", body,
    description: "Гайды и разборы по Skyumbra — текстовой RPG в браузере: классы, ранги, Пантеоны, снаряжение, мировой босс.",
    jsonld: { "@context": "https://schema.org", "@type": "Blog", name: "Блог Skyumbra", url: baseUrl(req) + "/blog", inLanguage: "ru" },
  });
}

export function renderPost(req, slug) {
  const posts = loadPosts();
  const p = posts.find((x) => x.slug === slug);
  if (!p) return null;
  const base = baseUrl(req);
  const related = posts.filter((x) => x.slug !== slug).slice(0, 3);
  const body = `<div class="crumbs"><a href="/blog">Блог</a> › ${esc(p.title)}</div>
<article>
<h1>${esc(p.title)}</h1>
<div class="meta">${fmtDate(p.date)} · ${p.minutes} мин чтения</div>
${p.html}
</article>
${cta(p.slug)}
${related.length ? `<h2>Читайте также</h2>${related.map((r) => `<div class="card"><h3><a href="/blog/${r.slug}">${esc(r.title)}</a></h3><div class="meta">${esc(r.description)}</div></div>`).join("")}` : ""}
<p class="note">Есть вопрос или своя находка? Обсудите на <a href="/forum">форуме Skyumbra</a>.</p>`;
  return layout(req, {
    title: p.title, description: p.description, path: `/blog/${p.slug}`, type: "article", body,
    jsonld: [
      { "@context": "https://schema.org", "@type": "Article", headline: p.title, description: p.description, inLanguage: "ru", datePublished: p.date, dateModified: p.updated,
        mainEntityOfPage: `${base}/blog/${p.slug}`, author: { "@type": "Organization", name: "Skyumbra" }, publisher: { "@type": "Organization", name: "Skyumbra" }, keywords: p.tags.join(", ") },
      { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "Блог", item: base + "/blog" }, { "@type": "ListItem", position: 2, name: p.title, item: `${base}/blog/${p.slug}` }] },
    ],
  });
}

export function renderFeed(req) {
  const base = baseUrl(req);
  const items = loadPosts().slice(0, 30).map((p) => `<item><title>${esc(p.title)}</title><link>${base}/blog/${p.slug}</link><guid>${base}/blog/${p.slug}</guid><pubDate>${new Date(p.date + "T09:00:00Z").toUTCString()}</pubDate><description>${esc(p.description)}</description></item>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Блог Skyumbra</title><link>${base}/blog</link><description>Гайды и новости Skyumbra</description><language>ru</language>${items}</channel></rss>`;
}

export function renderRobots(req) {
  const base = baseUrl(req);
  return `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nDisallow: /game\nDisallow: /play\nDisallow: /forum/new\n\nSitemap: ${base}/sitemap.xml\n`;
}

export function renderSitemap(req, extra) {
  const base = baseUrl(req);
  const urls = [{ loc: "/", pr: "1.0" }, { loc: "/blog", pr: "0.9" }, { loc: "/forum", pr: "0.6" }]
    .concat(loadPosts().map((p) => ({ loc: `/blog/${p.slug}`, last: p.updated, pr: "0.8" })))
    .concat(extra || []);
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${base}${esc(u.loc)}</loc>${u.last ? `<lastmod>${esc(String(u.last).slice(0, 10))}</lastmod>` : ""}<priority>${u.pr || "0.5"}</priority></url>`).join("")}</urlset>`;
}

// Адреса статей до переименования игры (Aeonira → Skyumbra): старые ссылки ведут на новые.
const OLD_SLUGS = {
  "chto-takoe-aeonira": "chto-takoe-skyumbra",
  "klassy-aeonira": "klassy-skyumbra",
  "panteony-aeonira": "panteony-skyumbra",
};

export function handleBlog(req, res, reqPath) {
  const p = reqPath.replace(/\/+$/, "") || "/";
  if (p === "/blog") { sendPage(req, res, 200, renderIndex(req)); return true; }
  if (p === "/blog/feed.xml") { sendText(req, res, 200, "application/rss+xml; charset=utf-8", renderFeed(req)); return true; }
  const m = /^\/blog\/([a-z0-9-]+)$/.exec(p);
  if (m && Object.hasOwn(OLD_SLUGS, m[1])) {
    res.writeHead(301, { Location: "/blog/" + OLD_SLUGS[m[1]], "Cache-Control": "public, max-age=86400" });
    res.end();
    return true;
  }
  if (m) {
    const html = renderPost(req, m[1]);
    if (html) { sendPage(req, res, 200, html); return true; }
    sendPage(req, res, 404, layout(req, { title: "Статья не найдена", noindex: true, path: p, body: `<h1>Статья не найдена</h1><p><a href="/blog">Вернуться в блог</a></p>` }), "no-store");
    return true;
  }
  return false;
}
