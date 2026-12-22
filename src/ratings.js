// Рейтинги таверны: герои по статам и Пантеоны.
import { rowAvatar, rowFrame } from "./avatars.js";
import { levelFromXp } from "./pantheon.js";

export const RATINGS = { top: 50, cacheMs: 60_000 };

// «Мощь» — те же веса, что у оценки предметов в игре (Hunt.score)
const num = (k) => `(CASE WHEN jsonb_typeof(p.data->'player'->'${k}') = 'number' THEN (p.data->'player'->>'${k}')::numeric ELSE 0 END)`;
const MIGHT = `(${num("power")} * 3 + ${num("vitality")} * 2 + ${num("maxHealth")} * 0.12 + ${num("accuracy")} * 2 + ${num("speed")} * 2.5 + ${num("will")} * 1.5 + ${num("crit")} * 40)`;
export const HERO_KINDS = {
  might: { title: "Мощь", expr: MIGHT },
  level: { title: "Уровень", expr: `(${num("level")} * 1000000000 + ${num("experience")})` },
  power: { title: "Сила", expr: num("power") },
  vitality: { title: "Защита", expr: num("vitality") },
  health: { title: "Здоровье", expr: num("maxHealth") },
};

const cache = new Map();
async function cached(key, fn) {
  const hit = cache.get(key);
  const now = Date.now();
  if (hit && now - hit.t < RATINGS.cacheMs) return hit.v;
  const v = await fn();
  cache.set(key, { t: now, v });
  return v;
}

function heroRow(r, i) {
  return {
    place: i + 1, id: r.id, hid: r.hero_no != null ? Number(r.hero_no) : null, name: r.name, classId: r.class_id,
    level: Number(r.level) || 1, rank: r.rank || "Искра",
    value: Math.round(Number(r.v) || 0),
    avatar: rowAvatar(r), frame: rowFrame(r),
  };
}

export async function heroRatings(sql, kind, playerId) {
  const k = HERO_KINDS[kind] ? kind : "might";
  const expr = HERO_KINDS[k].expr;
  const list = await cached("h:" + k, async () => {
    const rows = await sql(`
      SELECT p.id, p.hero_no, p.name, p.class_id, ${expr} AS v,
        p.data->'player'->>'level' AS level, p.data->'player'->>'rank' AS rank,
        p.avatar AS av, p.class_id AS av_class, p.data->'player'->>'gender' AS av_gender, p.data->'player'->>'frame' AS av_frame
      FROM players p
      WHERE p.banned_at IS NULL AND p.data ? 'player'
        AND NOT EXISTS (SELECT 1 FROM save_flags f WHERE f.player_id = p.id AND f.cleared = FALSE)
      ORDER BY v DESC, p.updated_at ASC
      LIMIT ${RATINGS.top}`, []);
    return rows.map(heroRow);
  });
  let me = null;
  if (playerId) {
    const mine = list.find((r) => r.id === playerId);
    if (mine) me = mine;
    else {
      const rows = await sql(`
        WITH m AS (SELECT ${expr} AS v FROM players p WHERE p.id = $1)
        SELECT (SELECT v FROM m) AS v,
          (SELECT COUNT(*) FROM players p WHERE p.banned_at IS NULL AND p.data ? 'player' AND ${expr} > (SELECT v FROM m)) AS above`, [playerId]);
      if (rows[0] && rows[0].v != null) me = { place: Number(rows[0].above) + 1, value: Math.round(Number(rows[0].v) || 0) };
    }
  }
  return { ok: true, kind: k, list: list.map(({ id, ...r }) => ({ ...r, mine: id === playerId })), me };
}

export async function pantheonRatings(sql, playerId) {
  const list = await cached("p", async () => {
    const rows = await sql`
      SELECT g.id, g.name, g.emblem, g.xp, l.name AS leader,
        (SELECT COUNT(*) FROM pantheon_members m WHERE m.pantheon_id = g.id) AS members
      FROM pantheons g LEFT JOIN players l ON l.id = g.leader_id
      ORDER BY g.xp DESC, g.id ASC
      LIMIT ${RATINGS.top}`;
    return rows.map((r, i) => ({ place: i + 1, id: Number(r.id), name: r.name, emblem: r.emblem, xp: Number(r.xp) || 0, level: levelFromXp(r.xp), members: Number(r.members) || 0, leader: r.leader || "" }));
  });
  let mine = null;
  if (playerId) {
    const m = await sql`SELECT pantheon_id FROM pantheon_members WHERE player_id = ${playerId} LIMIT 1`;
    if (m.length) {
      const pid = Number(m[0].pantheon_id);
      mine = list.find((r) => r.id === pid) || null;
      if (!mine) {
        const r = await sql`SELECT g.name, g.xp, (SELECT COUNT(*) FROM pantheons x WHERE x.xp > g.xp) AS above FROM pantheons g WHERE g.id = ${pid}`;
        if (r.length) mine = { place: Number(r[0].above) + 1, name: r[0].name, xp: Number(r[0].xp) || 0, level: levelFromXp(r[0].xp) };
      } else mine = { ...mine };
      if (mine) mine.id = pid;
    }
  }
  return { ok: true, list: list.map((r) => ({ ...r, mine: !!(mine && mine.id === r.id) })), mine };
}
