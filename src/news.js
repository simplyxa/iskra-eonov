// Вести площади: общая лента заметных событий (мировой босс, арена, мифическая ковка, контракты).
// Хранилище: createMemoryStore() для тестов, createSqlStore(sql) для сервера.
import { cleanText, hasBadWords } from "./pantheon.js";

export const NEWS = { keep: 120, show: 40, gapMs: 10000, detailMax: 60 };

// Тексты собирает сервер: клиент присылает только вид события и короткую деталь.
const KINDS = {
  boss_kill: (n) => `${n} нанёс последний удар Тирану Эфира. Тиран пал!`,
  arena_top: (n, d) => `${n} поднялся на ${d || "верх"} место в рейтинге арены.`,
  raid_kill: (n, d) => `Пантеон «${n}» одолел Кроноса на сложности «${d || "Обычная"}».`,
  arena_rank: (n, d) => `${n} достиг ранга «${d}» на арене.`,
  mythic_craft: (n, d) => `${n} выковал мифический предмет${d ? ": «" + d + "»" : ""}.`,
  contract_done: (n, d) => `${n} закрыл контракт${d ? " на «" + d + "»" : ""}.`,
  legendary_drop: (n, d) => `${n} добыл легендарную вещь${d ? ": «" + d + "»" : ""}.`,
};
// виды, которые может прислать сам клиент (остальные пишет только сервер)
export const CLIENT_KINDS = new Set(["mythic_craft", "contract_done", "legendary_drop"]);

export function newsText(kind, name, detail) {
  const fn = KINDS[kind];
  if (!fn) return "";
  return fn(name, detail);
}

export function createMemoryStore(seed) {
  const d = { seq: 0, rows: [], players: new Map(), last: new Map() };
  if (seed && seed.players) for (const p of seed.players) d.players.set(p.id, { ...p });
  return {
    kind: "memory",
    last: d.last,
    async playerInfo(id) { return d.players.get(id) || null; },
    async add(row) {
      d.seq += 1;
      d.rows.push({ id: d.seq, createdAt: new Date(), ...row });
      if (d.rows.length > NEWS.keep * 2) d.rows = d.rows.slice(-NEWS.keep);
      return d.seq;
    },
    async list() { return d.rows.slice(-NEWS.show).reverse().map((r) => ({ ...r })); },
  };
}

export async function initNewsTables(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS world_news (
      id BIGSERIAL PRIMARY KEY,
      player_id UUID,
      player_name TEXT NOT NULL,
      kind TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
}

export function createSqlStore(sql) {
  return {
    kind: "sql",
    last: new Map(),
    async playerInfo(id) {
      const r = await sql`SELECT id, name FROM players WHERE id = ${id}`;
      return r[0] ? { id: r[0].id, name: r[0].name } : null;
    },
    async add(row) {
      const r = await sql`INSERT INTO world_news (player_id, player_name, kind, body) VALUES (${row.playerId || null}, ${row.name}, ${row.kind}, ${row.text}) RETURNING id`;
      await sql`DELETE FROM world_news WHERE id < (SELECT COALESCE(MIN(id), 0) FROM (SELECT id FROM world_news ORDER BY id DESC LIMIT ${NEWS.keep}) t)`;
      return Number(r[0].id);
    },
    async list() {
      const r = await sql`SELECT id, player_id, player_name, kind, body, created_at FROM world_news ORDER BY id DESC LIMIT ${NEWS.show}`;
      return r.map((x) => ({ id: Number(x.id), playerId: x.player_id, name: x.player_name, kind: x.kind, text: x.body, createdAt: x.created_at }));
    },
  };
}

const fail = (status, error) => ({ ok: false, status, error });

// событие от сервера (без лимита частоты)
export async function pushNews(store, { playerId, name, kind, detail }) {
  const who = cleanText(name || "", 24) || "Безымянный";
  const det = detail != null ? cleanText(String(detail), NEWS.detailMax) : "";
  const text = newsText(kind, who, det && !hasBadWords(det) ? det : "");
  if (!text) return fail(400, "bad_kind");
  const id = await store.add({ playerId: playerId || null, name: who, kind, text });
  return { ok: true, id };
}

export async function postNews(store, { playerId, kind, detail, now }) {
  const t = now || new Date();
  if (!playerId) return fail(400, "need_player");
  if (!CLIENT_KINDS.has(kind)) return fail(400, "bad_kind");
  const info = await store.playerInfo(playerId);
  if (!info) return fail(404, "unknown_player");
  const last = store.last.get(playerId) || 0;
  if (t.getTime() - last < NEWS.gapMs) return fail(429, "too_fast");
  store.last.set(playerId, t.getTime());
  return pushNews(store, { playerId, name: info.name, kind, detail });
}

export async function getNews(store) {
  const rows = await store.list();
  return { ok: true, news: rows.map((r) => ({ id: r.id, kind: r.kind, text: r.text, at: r.createdAt })) };
}

export async function handleNews(req, res, ctx) {
  const { method, reqPath, send, readBody, bearerToken, sql, isUuid, getSessionUser, playerIdForUser, clientIp, allowWrite } = ctx;
  const store = ctx.store || (sql ? createSqlStore(sql) : createMemoryStore());
  const route = reqPath.replace(/\/+$/, "");
  const reply = (r) => send(req, res, r.ok ? 200 : (r.status || 400), r);
  if (method === "GET" && route === "/api/news") return reply(await getNews(store));
  if (method === "POST" && route === "/api/news") {
    if (allowWrite && !allowWrite(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = (await readBody(req)) || {};
    let playerId = isUuid && isUuid(body.playerId) ? body.playerId : null;
    if (!playerId && getSessionUser && sql) {
      const session = await getSessionUser(sql, bearerToken(req));
      if (session && !session.bannedAt) playerId = await playerIdForUser(sql, session.userId);
    }
    return reply(await postNews(store, { playerId, kind: String(body.kind || ""), detail: body.detail }));
  }
  return send(req, res, 404, { error: "Not found" });
}
