// Кто сейчас в игре: клиент раз в минуту отмечается, онлайн = отметка за последние 3 минуты.
import { rowAvatar, playerAvatar, rowFrame, playerFrame } from "./avatars.js";

export const ONLINE = { windowMs: 3 * 60_000, faces: 5, listMax: 300 };

export function createMemoryStore(seed) {
  const seen = new Map();
  const players = new Map();
  if (seed && seed.players) for (const p of seed.players) players.set(p.id, { ...p });
  return {
    kind: "memory",
    async touch(id, now) { if (players.has(id) || !seed) seen.set(id, now.getTime()); },
    async stats(now) {
      const since = now.getTime() - ONLINE.windowMs;
      const ids = [...seen.entries()].filter(([, t]) => t >= since).sort((a, b) => b[1] - a[1]).map(([id]) => id);
      return {
        count: ids.length,
        faces: ids.slice(0, ONLINE.faces).map((id) => { const p = players.get(id) || {}; return { name: p.name || "Герой", avatar: playerAvatar(p), frame: playerFrame(p) }; }),
      };
    },
  };
}

export async function initOnlineTables(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS player_online (
      player_id UUID PRIMARY KEY,
      seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
}

export function createSqlStore(sql) {
  return {
    kind: "sql",
    async touch(id, now) {
      await sql`INSERT INTO player_online (player_id, seen_at)
        SELECT ${id}, ${now.toISOString()} WHERE EXISTS (SELECT 1 FROM players WHERE id = ${id})
        ON CONFLICT (player_id) DO UPDATE SET seen_at = EXCLUDED.seen_at`;
    },
    async stats(now) {
      const since = new Date(now.getTime() - ONLINE.windowMs).toISOString();
      const c = await sql`SELECT COUNT(*)::int AS n FROM player_online WHERE seen_at >= ${since}`;
      const r = await sql`SELECT p.name, p.avatar AS av, p.class_id AS av_class, p.data->'player'->>'gender' AS av_gender, p.data->'player'->>'frame' AS av_frame
        FROM player_online o JOIN players p ON p.id = o.player_id
        WHERE o.seen_at >= ${since} AND p.banned_at IS NULL ORDER BY o.seen_at DESC LIMIT ${ONLINE.faces}`;
      return { count: Number(c[0] && c[0].n) || 0, faces: r.map((x) => ({ name: x.name, avatar: rowAvatar(x), frame: rowFrame(x) })) };
    },
    // все, кто в сети: для страницы «Игроки онлайн»
    async list(now) {
      const since = new Date(now.getTime() - ONLINE.windowMs).toISOString();
      const r = await sql`SELECT p.hero_no, p.name, p.class_id, p.data->'player'->>'level' AS level, p.data->'player'->>'rank' AS rank,
          p.avatar AS av, p.class_id AS av_class, p.data->'player'->>'gender' AS av_gender, p.data->'player'->>'frame' AS av_frame,
          g.name AS pantheon
        FROM player_online o JOIN players p ON p.id = o.player_id
        LEFT JOIN pantheon_members m ON m.player_id = p.id LEFT JOIN pantheons g ON g.id = m.pantheon_id
        WHERE o.seen_at >= ${since} AND p.banned_at IS NULL
        ORDER BY (CASE WHEN jsonb_typeof(p.data->'player'->'level') = 'number' THEN (p.data->'player'->>'level')::numeric ELSE 1 END) DESC, o.seen_at DESC LIMIT ${ONLINE.listMax}`;
      return r.map((x) => ({ hid: x.hero_no != null ? Number(x.hero_no) : null, name: x.name, classId: x.class_id, level: Number(x.level) || 1, rank: x.rank || "Искра", pantheon: x.pantheon || null, online: true, avatar: rowAvatar(x), frame: rowFrame(x) }));
    },
  };
}

// GET /api/online?playerId=… — отметиться (если есть id) и узнать, сколько игроков в сети
export async function handleOnline(req, res, ctx) {
  const { method, send, url, isUuid, store } = ctx;
  if (method !== "GET") return send(req, res, 405, { error: "Method not allowed" });
  const now = ctx.now || new Date();
  const q = url && url.searchParams ? url.searchParams.get("playerId") : null;
  if (ctx.reqPath === "/api/online/list") {
    try {
      const players = store.list ? await store.list(now) : [];
      return send(req, res, 200, { ok: true, players });
    } catch (e) {
      return send(req, res, 200, { ok: false, players: [] });
    }
  }
  try {
    if (isUuid && isUuid(q)) await store.touch(q, now);
    const s = await store.stats(now);
    return send(req, res, 200, { ok: true, count: Math.max(s.count, isUuid && isUuid(q) ? 1 : 0), faces: s.faces });
  } catch (e) {
    return send(req, res, 200, { ok: false, count: 0, faces: [] });
  }
}
