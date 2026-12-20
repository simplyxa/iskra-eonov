import { rowAvatar, playerAvatar, rowFrame, playerFrame } from "./avatars.js";
// Общий чат мира. Хранилище: createMemoryStore() для тестов, createSqlStore(sql) для сервера.
import { cleanText, chatText } from "./pantheon.js";

export const WORLD_CHAT = { max: 200, keep: 200, show: 60, gapMs: 3000, reportHideAt: 3 };

export function createMemoryStore(seed) {
  const d = { seq: 0, rows: [], reports: [], players: new Map(), last: new Map() };
  if (seed && seed.players) for (const p of seed.players) d.players.set(p.id, { ...p });
  return {
    kind: "memory",
    last: d.last,
    async playerInfo(id) { return d.players.get(id) || null; },
    async add(row) {
      d.seq += 1;
      d.rows.push({ id: d.seq, hidden: false, createdAt: new Date(), ...row });
      if (d.rows.length > WORLD_CHAT.keep * 2) d.rows = d.rows.slice(-WORLD_CHAT.keep);
      return d.seq;
    },
    async list(sinceId) { return d.rows.filter((r) => r.id > (sinceId || 0) && !r.hidden).slice(-WORLD_CHAT.show).map((r) => ({ ...r, avatar: playerAvatar(d.players.get(r.playerId)), frame: playerFrame(d.players.get(r.playerId)) })); },
    async get(id) { const r = d.rows.find((x) => x.id === Number(id)); return r ? { ...r } : null; },
    async hide(id) { const r = d.rows.find((x) => x.id === Number(id)); if (r) r.hidden = true; },
    async addReport(id, reporterId) {
      if (d.reports.some((x) => x.id === Number(id) && x.reporterId === reporterId)) return { duplicate: true, count: d.reports.filter((x) => x.id === Number(id)).length };
      d.reports.push({ id: Number(id), reporterId });
      return { duplicate: false, count: d.reports.filter((x) => x.id === Number(id)).length };
    },
  };
}

export async function initWorldChatTables(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS world_chat (
      id BIGSERIAL PRIMARY KEY,
      player_id UUID NOT NULL,
      player_name TEXT NOT NULL,
      body TEXT NOT NULL,
      hidden BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS world_chat_reports (
      message_id BIGINT NOT NULL,
      reporter_id UUID NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (message_id, reporter_id)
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
      const r = await sql`INSERT INTO world_chat (player_id, player_name, body) VALUES (${row.playerId}, ${row.name}, ${row.text}) RETURNING id`;
      await sql`DELETE FROM world_chat WHERE id < (SELECT COALESCE(MIN(id), 0) FROM (SELECT id FROM world_chat ORDER BY id DESC LIMIT ${WORLD_CHAT.keep}) t)`;
      return Number(r[0].id);
    },
    async list(sinceId) {
      const r = await sql`
        SELECT w.id, w.player_id, w.player_name, w.body, w.created_at, p.hero_no AS hno, p.avatar AS av, p.class_id AS av_class, p.data->'player'->>'gender' AS av_gender, p.data->'player'->>'frame' AS av_frame
        FROM world_chat w LEFT JOIN players p ON p.id = w.player_id
        WHERE w.id > ${Number(sinceId) || 0} AND w.hidden = FALSE ORDER BY w.id DESC LIMIT ${WORLD_CHAT.show}`;
      return r.reverse().map((x) => ({ id: Number(x.id), playerId: x.player_id, hid: x.hno != null ? Number(x.hno) : null, name: x.player_name, text: x.body, createdAt: x.created_at, avatar: rowAvatar(x), frame: rowFrame(x) }));
    },
    async get(id) { const r = await sql`SELECT id, player_id FROM world_chat WHERE id = ${Number(id)}`; return r[0] ? { id: Number(r[0].id), playerId: r[0].player_id } : null; },
    async hide(id) { await sql`UPDATE world_chat SET hidden = TRUE WHERE id = ${Number(id)}`; },
    async addReport(id, reporterId) {
      const ins = await sql`INSERT INTO world_chat_reports (message_id, reporter_id) VALUES (${Number(id)}, ${reporterId}) ON CONFLICT DO NOTHING RETURNING message_id`;
      const c = await sql`SELECT COUNT(*)::int AS n FROM world_chat_reports WHERE message_id = ${Number(id)}`;
      return { duplicate: !ins.length, count: c[0]?.n || 0 };
    },
  };
}

const fail = (status, error) => ({ ok: false, status, error });

export async function getWorldChat(store, { playerId, since }) {
  const rows = await store.list(Number(since) || 0);
  return { ok: true, messages: rows.map((r) => ({ id: r.id, hid: r.hid || null, name: r.name, avatar: r.avatar || null, frame: r.frame || null, text: r.text, mine: !!playerId && r.playerId === playerId, at: r.createdAt })) };
}

export async function postWorldChat(store, { playerId, text, now }) {
  const t = now || new Date();
  if (!playerId) return fail(400, "need_player");
  const info = await store.playerInfo(playerId);
  if (!info) return fail(404, "unknown_player");
  const clean = cleanText(text, WORLD_CHAT.max);
  if (!clean) return fail(400, "empty");
  const last = store.last.get(playerId) || 0;
  if (t.getTime() - last < WORLD_CHAT.gapMs) return fail(429, "too_fast");
  store.last.set(playerId, t.getTime());
  const shown = chatText(clean);
  const id = await store.add({ playerId, name: info.name, text: shown });
  return { ok: true, id };
}

export async function reportWorldChat(store, { playerId, target }) {
  if (!playerId) return fail(400, "need_player");
  const msg = await store.get(target);
  if (!msg) return fail(404, "no_message");
  if (msg.playerId === playerId) return fail(400, "self");
  const r = await store.addReport(msg.id, playerId);
  if (r.count >= WORLD_CHAT.reportHideAt) await store.hide(msg.id);
  return { ok: true, duplicate: r.duplicate };
}

export async function handleWorldChat(req, res, ctx) {
  const { method, reqPath, url, send, readBody, bearerToken, sql, isUuid, getSessionUser, playerIdForUser, clientIp, allowWrite } = ctx;
  const store = ctx.store || (sql ? createSqlStore(sql) : createMemoryStore());
  const resolveId = async (candidate) => {
    let id = isUuid && isUuid(candidate) ? candidate : null;
    if (!id && getSessionUser && sql) {
      const session = await getSessionUser(sql, bearerToken(req));
      if (session) id = await playerIdForUser(sql, session.userId);
    }
    return id;
  };
  const reply = (r) => send(req, res, r.ok ? 200 : (r.status || 400), r);
  const route = reqPath.replace(/\/+$/, "");
  if (method === "GET" && route === "/api/chat") {
    return reply(await getWorldChat(store, { playerId: await resolveId(url.searchParams.get("playerId")), since: url.searchParams.get("since") }));
  }
  if (method === "POST" && (route === "/api/chat" || route === "/api/chat/report")) {
    if (allowWrite && !allowWrite(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = (await readBody(req)) || {};
    const playerId = await resolveId(body.playerId);
    if (route === "/api/chat/report") return reply(await reportWorldChat(store, { playerId, target: body.target }));
    return reply(await postWorldChat(store, { playerId, text: body.text }));
  }
  return send(req, res, 404, { error: "Not found" });
}
