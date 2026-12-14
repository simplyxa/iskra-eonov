import { rowAvatar, playerAvatar, rowFrame, playerFrame } from "./avatars.js";
// Форум Skyumbra. Читать можно без входа (страницы рендерит сервер, их видят поисковики), писать — героем с облачным сохранением.
import { hasBadWords } from "./pantheon.js";
import { esc, layout, sendPage, baseUrl } from "./site.js";

export const FORUM = {
  titleMin: 4, titleMax: 80, bodyMin: 2, bodyMax: 4000, perPage: 20, threadsPerPage: 25,
  threadGapMs: 60_000, postGapMs: 15_000, dayLimit: 40, reportHideAt: 3, maxLinks: 2,
};
export const CATEGORIES = [
  { id: "news", name: "Новости и анонсы", desc: "Обновления игры и объявления команды.", adminOnly: true },
  { id: "general", name: "Общий разговор", desc: "Всё об Skyumbra: впечатления, вопросы, истории героев." },
  { id: "guides", name: "Гайды и билды", desc: "Классы, умения, снаряжение, прохождение зон и боссов." },
  { id: "pantheons", name: "Пантеоны", desc: "Набор в гильдии, поиск Пантеона, договорённости." },
  { id: "bugs", name: "Ошибки и предложения", desc: "Нашли ошибку или есть идея — расскажите здесь." },
];
const CAT = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

export function cleanBody(raw, max) {
  return String(raw == null ? "" : raw).replace(/\r/g, "").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
}
export function cleanTitle(raw) { return String(raw == null ? "" : raw).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, FORUM.titleMax); }
const linkCount = (t) => (String(t).match(/https?:\/\/|www\./gi) || []).length;

export function createMemoryStore(seed) {
  const d = { tid: 0, pid: 0, threads: [], posts: [], reports: [], players: new Map(), last: new Map() };
  if (seed && seed.players) for (const p of seed.players) d.players.set(p.id, { ...p });
  const visThreads = (cat) => d.threads.filter((t) => !t.hidden && (!cat || t.category === cat));
  const order = (a, b) => (b.pinned - a.pinned) || (b.lastPostAt - a.lastPostAt) || (b.id - a.id);
  return {
    kind: "memory", last: d.last, day: new Map(),
    async playerInfo(id) { return d.players.get(id) || null; },
    async createThread(row) { d.tid += 1; const now = row.now || new Date(); d.threads.push({ id: d.tid, category: row.category, title: row.title, playerId: row.playerId, name: row.name, classId: row.classId || null, createdAt: now, lastPostAt: now.getTime(), posts: 0, pinned: row.pinned ? 1 : 0, locked: false, hidden: false }); return d.tid; },
    async addPost(row) { d.pid += 1; const now = row.now || new Date(); d.posts.push({ id: d.pid, threadId: row.threadId, playerId: row.playerId, name: row.name, classId: row.classId || null, body: row.body, createdAt: now, hidden: false }); const t = d.threads.find((x) => x.id === row.threadId); if (t) { t.posts += 1; t.lastPostAt = now.getTime(); } return d.pid; },
    async listThreads(cat, offset, limit) { return visThreads(cat).sort(order).slice(offset, offset + limit).map((t) => ({ ...t })); },
    async countThreads(cat) { return visThreads(cat).length; },
    async stats() { const o = {}; for (const c of CATEGORIES) { const ts = visThreads(c.id); o[c.id] = { threads: ts.length, posts: ts.reduce((s, t) => s + t.posts, 0) }; } return o; },
    async latest(limit) { return visThreads().sort((a, b) => b.lastPostAt - a.lastPostAt).slice(0, limit).map((t) => ({ ...t })); },
    async getThread(id) { const t = d.threads.find((x) => x.id === Number(id)); return t ? { ...t } : null; },
    async listPosts(threadId, offset, limit) { return d.posts.filter((p) => p.threadId === Number(threadId) && !p.hidden).slice(offset, offset + limit).map((p) => ({ ...p, avatar: playerAvatar(d.players.get(p.playerId)), frame: playerFrame(d.players.get(p.playerId)) })); },
    async countPosts(threadId) { return d.posts.filter((p) => p.threadId === Number(threadId) && !p.hidden).length; },
    async getPost(id) { const p = d.posts.find((x) => x.id === Number(id)); return p ? { ...p } : null; },
    async hide(type, id) { const r = (type === "thread" ? d.threads : d.posts).find((x) => x.id === Number(id)); if (r) r.hidden = true; },
    async setFlag(id, key, val) { const t = d.threads.find((x) => x.id === Number(id)); if (t) t[key] = key === "pinned" ? (val ? 1 : 0) : !!val; },
    async addReport(type, id, reporterId) {
      if (d.reports.some((x) => x.type === type && x.id === Number(id) && x.reporterId === reporterId)) return { duplicate: true, count: d.reports.filter((x) => x.type === type && x.id === Number(id)).length };
      d.reports.push({ type, id: Number(id), reporterId });
      return { duplicate: false, count: d.reports.filter((x) => x.type === type && x.id === Number(id)).length };
    },
    async dayCount(playerId, now) { const k = playerId + ":" + now.toISOString().slice(0, 10); return this.day.get(k) || 0; },
    async dayBump(playerId, now) { const k = playerId + ":" + now.toISOString().slice(0, 10); this.day.set(k, (this.day.get(k) || 0) + 1); },
  };
}

export async function initForumTables(sql) {
  await sql`CREATE TABLE IF NOT EXISTS forum_threads (
    id BIGSERIAL PRIMARY KEY, category TEXT NOT NULL, title TEXT NOT NULL, player_id UUID NOT NULL, player_name TEXT NOT NULL, class_id TEXT,
    posts INT NOT NULL DEFAULT 0, pinned BOOLEAN NOT NULL DEFAULT FALSE, locked BOOLEAN NOT NULL DEFAULT FALSE, hidden BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(), last_post_at TIMESTAMPTZ DEFAULT NOW())`;
  await sql`CREATE INDEX IF NOT EXISTS forum_threads_cat_idx ON forum_threads (category, hidden, pinned DESC, last_post_at DESC)`;
  await sql`CREATE TABLE IF NOT EXISTS forum_posts (
    id BIGSERIAL PRIMARY KEY, thread_id BIGINT NOT NULL, player_id UUID NOT NULL, player_name TEXT NOT NULL, class_id TEXT, body TEXT NOT NULL,
    hidden BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW())`;
  await sql`CREATE INDEX IF NOT EXISTS forum_posts_thread_idx ON forum_posts (thread_id, id)`;
  await sql`CREATE TABLE IF NOT EXISTS forum_reports (
    kind TEXT NOT NULL, target_id BIGINT NOT NULL, reporter_id UUID NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (kind, target_id, reporter_id))`;
  await sql`CREATE TABLE IF NOT EXISTS forum_day (player_id UUID NOT NULL, day DATE NOT NULL, n INT NOT NULL DEFAULT 0, PRIMARY KEY (player_id, day))`;
}

const tRow = (x) => ({ id: Number(x.id), category: x.category, title: x.title, playerId: x.player_id, name: x.player_name, classId: x.class_id, posts: x.posts, pinned: x.pinned ? 1 : 0, locked: !!x.locked, hidden: !!x.hidden, createdAt: new Date(x.created_at), lastPostAt: new Date(x.last_post_at).getTime() });
const pRow = (x) => ({ id: Number(x.id), threadId: Number(x.thread_id), playerId: x.player_id, name: x.player_name, classId: x.class_id, body: x.body, createdAt: new Date(x.created_at), hidden: !!x.hidden });

export function createSqlStore(sql) {
  return {
    kind: "sql", last: new Map(),
    async playerInfo(id) { const r = await sql`SELECT id, name, class_id FROM players WHERE id = ${id}`; return r[0] ? { id: r[0].id, name: r[0].name, classId: r[0].class_id } : null; },
    async createThread(row) { const r = await sql`INSERT INTO forum_threads (category, title, player_id, player_name, class_id, pinned) VALUES (${row.category}, ${row.title}, ${row.playerId}, ${row.name}, ${row.classId || null}, ${!!row.pinned}) RETURNING id`; return Number(r[0].id); },
    async addPost(row) {
      const r = await sql`INSERT INTO forum_posts (thread_id, player_id, player_name, class_id, body) VALUES (${row.threadId}, ${row.playerId}, ${row.name}, ${row.classId || null}, ${row.body}) RETURNING id`;
      await sql`UPDATE forum_threads SET posts = posts + 1, last_post_at = NOW() WHERE id = ${row.threadId}`;
      return Number(r[0].id);
    },
    async listThreads(cat, offset, limit) {
      const r = cat ? await sql`SELECT * FROM forum_threads WHERE category = ${cat} AND hidden = FALSE ORDER BY pinned DESC, last_post_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`
        : await sql`SELECT * FROM forum_threads WHERE hidden = FALSE ORDER BY last_post_at DESC LIMIT ${limit} OFFSET ${offset}`;
      return r.map(tRow);
    },
    async countThreads(cat) { const r = await sql`SELECT COUNT(*)::int AS n FROM forum_threads WHERE category = ${cat} AND hidden = FALSE`; return r[0]?.n || 0; },
    async stats() {
      const r = await sql`SELECT category, COUNT(*)::int AS threads, COALESCE(SUM(posts), 0)::int AS posts FROM forum_threads WHERE hidden = FALSE GROUP BY category`;
      const o = {}; for (const c of CATEGORIES) o[c.id] = { threads: 0, posts: 0 }; for (const x of r) if (o[x.category]) o[x.category] = { threads: x.threads, posts: x.posts }; return o;
    },
    async latest(limit) { const r = await sql`SELECT * FROM forum_threads WHERE hidden = FALSE ORDER BY last_post_at DESC LIMIT ${limit}`; return r.map(tRow); },
    async getThread(id) { const r = await sql`SELECT * FROM forum_threads WHERE id = ${Number(id) || 0}`; return r[0] ? tRow(r[0]) : null; },
    async listPosts(threadId, offset, limit) { const r = await sql`SELECT f.*, p.avatar AS av, p.class_id AS av_class, p.data->'player'->>'gender' AS av_gender, p.data->'player'->>'frame' AS av_frame FROM forum_posts f LEFT JOIN players p ON p.id = f.player_id WHERE f.thread_id = ${Number(threadId)} AND f.hidden = FALSE ORDER BY f.id LIMIT ${limit} OFFSET ${offset}`; return r.map((x) => ({ ...pRow(x), avatar: rowAvatar(x), frame: rowFrame(x) })); },
    async countPosts(threadId) { const r = await sql`SELECT COUNT(*)::int AS n FROM forum_posts WHERE thread_id = ${Number(threadId)} AND hidden = FALSE`; return r[0]?.n || 0; },
    async getPost(id) { const r = await sql`SELECT * FROM forum_posts WHERE id = ${Number(id) || 0}`; return r[0] ? pRow(r[0]) : null; },
    async hide(type, id) { if (type === "thread") await sql`UPDATE forum_threads SET hidden = TRUE WHERE id = ${Number(id)}`; else await sql`UPDATE forum_posts SET hidden = TRUE WHERE id = ${Number(id)}`; },
    async setFlag(id, key, val) { if (key === "pinned") await sql`UPDATE forum_threads SET pinned = ${!!val} WHERE id = ${Number(id)}`; else await sql`UPDATE forum_threads SET locked = ${!!val} WHERE id = ${Number(id)}`; },
    async addReport(type, id, reporterId) {
      const ins = await sql`INSERT INTO forum_reports (kind, target_id, reporter_id) VALUES (${type}, ${Number(id)}, ${reporterId}) ON CONFLICT DO NOTHING RETURNING target_id`;
      const c = await sql`SELECT COUNT(*)::int AS n FROM forum_reports WHERE kind = ${type} AND target_id = ${Number(id)}`;
      return { duplicate: !ins.length, count: c[0]?.n || 0 };
    },
    async dayCount(playerId, now) { const r = await sql`SELECT n FROM forum_day WHERE player_id = ${playerId} AND day = ${now.toISOString().slice(0, 10)}`; return r[0]?.n || 0; },
    async dayBump(playerId, now) { await sql`INSERT INTO forum_day (player_id, day, n) VALUES (${playerId}, ${now.toISOString().slice(0, 10)}, 1) ON CONFLICT (player_id, day) DO UPDATE SET n = forum_day.n + 1`; },
  };
}

const fail = (status, error) => ({ ok: false, status, error });

async function guard(store, { playerId, isAdmin, now, gap, kind }) {
  if (!playerId) return fail(400, "need_player");
  const info = await store.playerInfo(playerId);
  if (!info) return fail(404, "unknown_player");
  const t = now.getTime(), key = kind + ":" + playerId;
  if (!isAdmin && t - (store.last.get(key) || 0) < gap) return fail(429, "too_fast");
  if (!isAdmin && (await store.dayCount(playerId, now)) >= FORUM.dayLimit) return fail(429, "day_limit");
  return { ok: true, info, key, t };
}
function checkText(text) {
  const body = cleanBody(text, FORUM.bodyMax);
  if (body.length < FORUM.bodyMin) return { error: "empty" };
  if (linkCount(body) > FORUM.maxLinks) return { error: "too_many_links" };
  return { body: hasBadWords(body) ? body.replace(/\S/g, "*") : body };
}

export async function postThread(store, { playerId, isAdmin, category, title, text, now }) {
  const n = now || new Date();
  const cat = CAT[category];
  if (!cat) return fail(400, "bad_category");
  if (cat.adminOnly && !isAdmin) return fail(403, "admin_only");
  const ti = cleanTitle(title);
  if (ti.length < FORUM.titleMin) return fail(400, "title_short");
  if (hasBadWords(ti) || linkCount(ti)) return fail(400, "bad_title");
  const tx = checkText(text);
  if (tx.error) return fail(400, tx.error);
  const g = await guard(store, { playerId, isAdmin, now: n, gap: FORUM.threadGapMs, kind: "thread" });
  if (!g.ok) return g;
  store.last.set(g.key, g.t);
  const id = await store.createThread({ category, title: ti, playerId, name: g.info.name, classId: g.info.classId, pinned: false, now: n });
  await store.addPost({ threadId: id, playerId, name: g.info.name, classId: g.info.classId, body: tx.body, now: n });
  if (!isAdmin) await store.dayBump(playerId, n);
  return { ok: true, id, url: `/forum/t/${id}` };
}

export async function postReply(store, { playerId, isAdmin, threadId, text, now }) {
  const n = now || new Date();
  const th = await store.getThread(threadId);
  if (!th || th.hidden) return fail(404, "no_thread");
  if (th.locked && !isAdmin) return fail(403, "locked");
  if (CAT[th.category] && CAT[th.category].adminOnly && !isAdmin) return fail(403, "admin_only");
  const tx = checkText(text);
  if (tx.error) return fail(400, tx.error);
  const g = await guard(store, { playerId, isAdmin, now: n, gap: FORUM.postGapMs, kind: "post" });
  if (!g.ok) return g;
  store.last.set(g.key, g.t);
  const id = await store.addPost({ threadId: th.id, playerId, name: g.info.name, classId: g.info.classId, body: tx.body, now: n });
  if (!isAdmin) await store.dayBump(playerId, n);
  const count = await store.countPosts(th.id);
  return { ok: true, id, page: Math.max(1, Math.ceil(count / FORUM.perPage)), url: `/forum/t/${th.id}?page=${Math.max(1, Math.ceil(count / FORUM.perPage))}#p${id}` };
}

export async function reportItem(store, { playerId, type, id }) {
  if (!playerId) return fail(400, "need_player");
  if (type !== "post" && type !== "thread") return fail(400, "bad_type");
  const target = type === "post" ? await store.getPost(id) : await store.getThread(id);
  if (!target) return fail(404, "not_found");
  if (target.playerId === playerId) return fail(400, "self");
  const r = await store.addReport(type, target.id, playerId);
  if (r.count >= FORUM.reportHideAt) await store.hide(type, target.id);
  return { ok: true, duplicate: r.duplicate };
}

export async function moderate(store, { isAdmin, action, type, id }) {
  if (!isAdmin) return fail(403, "admin_only");
  if (action === "hide") { await store.hide(type === "post" ? "post" : "thread", id); return { ok: true }; }
  if (["pin", "unpin", "lock", "unlock"].includes(action)) { await store.setFlag(id, action.endsWith("pin") ? "pinned" : "locked", action === "pin" || action === "lock"); return { ok: true }; }
  return fail(400, "bad_action");
}

// ---------- страницы ----------
const fmt = (d) => { try { return new Date(d).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" }); } catch { return ""; } };
const pager = (base, page, pages) => pages <= 1 ? "" : `<div class="pager">${page > 1 ? `<a href="${base}${page - 1 > 1 ? "?page=" + (page - 1) : ""}">← Назад</a>` : ""}<span class="meta">Страница ${page} из ${pages}</span>${page < pages ? `<a href="${base}?page=${page + 1}">Дальше →</a>` : ""}</div>`;
const crumbs = (parts) => `<div class="crumbs"><a href="/forum">Форум</a>${parts.map((p) => ` › ${p.href ? `<a href="${p.href}">${esc(p.t)}</a>` : esc(p.t)}`).join("")}</div>`;

const CLIENT = `<script>
(function(){
var K={id:"skyforge_text_rpg_player_id",tok:"skyforge_text_rpg_player_token",ses:"skyforge_text_rpg_session"};
function ls(k){try{return localStorage.getItem(k)}catch(e){return null}}
function auth(){var h={"Content-Type":"application/json"},s=ls(K.ses)||ls(K.tok);if(s)h.Authorization="Bearer "+s;return h}
var ERR={need_player:"Чтобы писать на форуме, войдите в игру и сохраните героя в облаке.",unknown_player:"Героя ещё нет на сервере. Откройте игру и подождите сохранения.",too_fast:"Слишком часто. Подождите немного.",day_limit:"Дневной лимит сообщений исчерпан.",empty:"Слишком короткое сообщение.",title_short:"Заголовок слишком короткий.",bad_title:"В заголовке недопустимые слова или ссылки.",too_many_links:"Слишком много ссылок.",admin_only:"Здесь пишет только команда игры.",locked:"Тема закрыта.",no_thread:"Тема не найдена.",self:"Нельзя жаловаться на своё сообщение.",network:"Нет связи с сервером."};
function call(path,body){body.playerId=ls(K.id)||undefined;return fetch(path,{method:"POST",headers:auth(),body:JSON.stringify(body)}).then(function(r){return r.json().catch(function(){return{ok:false,error:"network"}})}).catch(function(){return{ok:false,error:"network"}})}
function say(el,t,bad){if(el){el.textContent=t;el.className=bad?"err":"note"}}
var logged=!!(ls(K.id)||ls(K.ses)||ls(K.tok));
document.querySelectorAll("[data-needs-login]").forEach(function(n){n.hidden=logged});
document.querySelectorAll("[data-form]").forEach(function(f){f.hidden=!logged});
var form=document.querySelector("form[data-kind]");
if(form)form.addEventListener("submit",function(e){e.preventDefault();var st=form.querySelector(".status"),b=form.querySelector("button");b.disabled=true;say(st,"Отправляю…");
var kind=form.getAttribute("data-kind"),d={text:form.text.value};
if(kind==="thread"){d.category=form.getAttribute("data-cat");d.title=form.title.value}else d.threadId=form.getAttribute("data-thread");
call(kind==="thread"?"/api/forum/thread":"/api/forum/post",d).then(function(r){b.disabled=false;if(r&&r.ok){location.href=r.url}else say(st,ERR[r&&r.error]||"Не удалось отправить.",true)})});
document.querySelectorAll("[data-report]").forEach(function(a){a.addEventListener("click",function(){var p=a.getAttribute("data-report").split(":");call("/api/forum/report",{type:p[0],id:p[1]}).then(function(r){a.textContent=r&&r.ok?"Жалоба отправлена":(ERR[r&&r.error]||"Ошибка");a.disabled=true})})});
})();
</script>`;

const loginNote = `<p class="note" data-needs-login>Читать можно без входа. Чтобы писать, <a href="/">откройте игру</a> и сохраните героя: пишете вы под его именем.</p>`;

export function renderHome(req, stats, latest) {
  const body = `<h1>Форум Skyumbra</h1>
<p class="meta">Обсуждайте игру, делитесь билдами, ищите Пантеон и сообщайте об ошибках.</p>
${CATEGORIES.map((c) => `<div class="card"><h2><a href="/forum/c/${c.id}">${esc(c.name)}</a></h2><div class="meta">${esc(c.desc)}</div><div class="meta">Тем: ${stats[c.id]?.threads || 0} · Сообщений: ${stats[c.id]?.posts || 0}</div></div>`).join("")}
${latest.length ? `<h2>Свежие обсуждения</h2><table class="list">${latest.map((t) => `<tr><td><a href="/forum/t/${t.id}">${esc(t.title)}</a><div class="meta">${esc(CAT[t.category]?.name || "")} · ${esc(t.name)}</div></td><td class="meta" style="text-align:right">${t.posts}</td></tr>`).join("")}</table>` : ""}
${loginNote}`;
  return layout(req, { title: "Форум", path: "/forum", body, description: "Форум Skyumbra: обсуждение игры, гайды и билды, поиск Пантеона, ошибки и предложения." });
}

export function renderCategory(req, cat, threads, page, pages) {
  const base = `/forum/c/${cat.id}`;
  const body = `${crumbs([{ t: cat.name }])}<h1>${esc(cat.name)}</h1><p class="meta">${esc(cat.desc)}</p>
${cat.adminOnly ? "" : `<p><a class="play-btn small" href="/forum/new?cat=${cat.id}">Новая тема</a></p>`}
${threads.length ? `<table class="list">${threads.map((t) => `<tr><td>${t.pinned ? "📌 " : ""}${t.locked ? "🔒 " : ""}<a href="/forum/t/${t.id}">${esc(t.title)}</a><div class="meta">${esc(t.name)} · ${fmt(t.lastPostAt)}</div></td><td class="meta" style="text-align:right">${Math.max(0, t.posts - 1)} отв.</td></tr>`).join("")}</table>` : `<p class="meta">Пока нет тем. Станьте первым.</p>`}
${pager(base, page, pages)}${loginNote}`;
  return layout(req, { title: cat.name + " — форум", path: base + (page > 1 ? "?page=" + page : ""), body, description: `${cat.name}: ${cat.desc}`, noindex: page > 1 });
}

export function renderThread(req, th, posts, page, pages) {
  const cat = CAT[th.category];
  const base = `/forum/t/${th.id}`;
  const first = posts[0];
  const body = `${crumbs([{ t: cat ? cat.name : "Тема", href: `/forum/c/${th.category}` }, { t: th.title }])}<h1>${esc(th.title)}</h1>
${posts.map((p) => `<div class="post" id="p${p.id}"><div class="who">${p.avatar ? `<span class="ava pf-${esc(p.frame || "base")}"><img src="/art/avatar_${esc(p.avatar)}.webp" alt="" width="30" height="30" loading="lazy"></span>` : ""}${esc(p.name)} <span class="meta">· ${fmt(p.createdAt)}</span></div><div class="body">${esc(p.body)}</div><button class="link" data-report="post:${p.id}" data-form hidden>Пожаловаться</button></div>`).join("")}
${pager(base, page, pages)}
${th.locked || (cat && cat.adminOnly) ? `<p class="note">Тема закрыта для ответов.</p>` : `<div data-form hidden><h3>Ответить</h3><form data-kind="post" data-thread="${th.id}"><textarea name="text" maxlength="${FORUM.bodyMax}" required placeholder="Ваш ответ"></textarea><p><button class="btn" type="submit">Отправить</button> <span class="status note"></span></p></form></div>${loginNote}`}
${CLIENT}`;
  const desc = first ? String(first.body).replace(/\s+/g, " ").slice(0, 160) : th.title;
  return layout(req, {
    title: th.title, path: base + (page > 1 ? "?page=" + page : ""), body, description: desc, noindex: page > 1,
    jsonld: { "@context": "https://schema.org", "@type": "DiscussionForumPosting", headline: th.title, author: { "@type": "Person", name: th.name }, datePublished: new Date(th.createdAt).toISOString(), inLanguage: "ru", url: baseUrl(req) + base, commentCount: Math.max(0, th.posts - 1) },
  });
}

export function renderNew(req, cat) {
  const body = `${crumbs([{ t: cat.name, href: `/forum/c/${cat.id}` }, { t: "Новая тема" }])}<h1>Новая тема</h1>
<div data-form hidden><form data-kind="thread" data-cat="${cat.id}">
<p><input type="text" name="title" maxlength="${FORUM.titleMax}" required placeholder="Заголовок"></p>
<p><textarea name="text" maxlength="${FORUM.bodyMax}" required placeholder="Текст сообщения"></textarea></p>
<p><button class="btn" type="submit">Создать тему</button> <span class="status note"></span></p></form></div>
${loginNote}${CLIENT}`;
  return layout(req, { title: "Новая тема — " + cat.name, path: "/forum/new", body, noindex: true });
}

export async function handleForum(req, res, ctx) {
  const { method, reqPath, url, send, readBody, bearerToken, sql, isUuid, getSessionUser, playerIdForUser, clientIp, allowWrite } = ctx;
  const store = ctx.store || (sql ? createSqlStore(sql) : createMemoryStore());
  const route = reqPath.replace(/\/+$/, "") || "/";
  const who = async (candidate) => {
    let id = isUuid && isUuid(candidate) ? candidate : null, isAdmin = false;
    if (getSessionUser && sql) {
      const session = await getSessionUser(sql, bearerToken(req));
      if (session) { if (session.bannedAt) return { id: null, isAdmin: false }; isAdmin = session.role === "admin"; if (!id) id = await playerIdForUser(sql, session.userId); }
    }
    return { id, isAdmin };
  };
  const reply = (r) => send(req, res, r.ok ? 200 : (r.status || 400), r);

  if (route.startsWith("/api/forum")) {
    if (method !== "POST") return send(req, res, 404, { error: "Not found" });
    if (allowWrite && !allowWrite(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = (await readBody(req)) || {};
    const me = await who(body.playerId);
    if (route === "/api/forum/thread") return reply(await postThread(store, { playerId: me.id, isAdmin: me.isAdmin, category: body.category, title: body.title, text: body.text }));
    if (route === "/api/forum/post") return reply(await postReply(store, { playerId: me.id, isAdmin: me.isAdmin, threadId: body.threadId, text: body.text }));
    if (route === "/api/forum/report") return reply(await reportItem(store, { playerId: me.id, type: body.type, id: body.id }));
    if (route === "/api/forum/mod") return reply(await moderate(store, { isAdmin: me.isAdmin, action: body.action, type: body.type, id: body.id }));
    return send(req, res, 404, { error: "Not found" });
  }

  if (method !== "GET") return false;
  const page = Math.max(1, Math.min(10000, parseInt(url.searchParams.get("page"), 10) || 1));
  const notFound = () => sendPage(req, res, 404, layout(req, { title: "Не найдено", noindex: true, path: route, body: `<h1>Не найдено</h1><p><a href="/forum">Вернуться на форум</a></p>` }), "no-store");
  if (route === "/forum") { sendPage(req, res, 200, renderHome(req, await store.stats(), await store.latest(8)), "public, max-age=60"); return true; }
  let m;
  if ((m = /^\/forum\/c\/([a-z]+)$/.exec(route))) {
    const cat = CAT[m[1]]; if (!cat) { notFound(); return true; }
    const total = await store.countThreads(cat.id), pages = Math.max(1, Math.ceil(total / FORUM.threadsPerPage));
    sendPage(req, res, 200, renderCategory(req, cat, await store.listThreads(cat.id, (page - 1) * FORUM.threadsPerPage, FORUM.threadsPerPage), Math.min(page, pages), pages), "public, max-age=60");
    return true;
  }
  if (route === "/forum/new") {
    const cat = CAT[url.searchParams.get("cat")];
    if (!cat || cat.adminOnly) { notFound(); return true; }
    sendPage(req, res, 200, renderNew(req, cat), "no-store"); return true;
  }
  if ((m = /^\/forum\/t\/(\d{1,12})$/.exec(route))) {
    const th = await store.getThread(m[1]);
    if (!th || th.hidden) { notFound(); return true; }
    const total = await store.countPosts(th.id), pages = Math.max(1, Math.ceil(total / FORUM.perPage)), pg = Math.min(page, pages);
    sendPage(req, res, 200, renderThread(req, th, await store.listPosts(th.id, (pg - 1) * FORUM.perPage, FORUM.perPage), pg, pages), "public, max-age=30");
    return true;
  }
  return false;
}

export async function sitemapThreads(store, limit) {
  const rows = await store.latest(limit || 200);
  return rows.map((t) => ({ loc: `/forum/t/${t.id}`, last: new Date(t.lastPostAt).toISOString(), pr: "0.4" }));
}
