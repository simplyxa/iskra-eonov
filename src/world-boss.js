import { etherMove } from "./ether.js";
import { resolveHero } from "./identity.js";
import { withLock } from "./lock.js";
import { rowAvatar, rowFrame } from "./avatars.js";
const TZ = "Asia/Jerusalem";
export const WORLD_BOSS = {
  id: "world_ether_tyrant",
  name: "Тиран Эфира",
  maxHp: 120000,
  attemptsPerDay: 3,
  minHitGapMs: 8000,
  restAfterKillMs: 2 * 60 * 60 * 1000,
  maxLevel: 80,
  maxReported: 20000,
};

export function jerusalemDay(now = new Date()) {
  const parts = jerusalemParts(now);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function jerusalemParts(now = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const bag = {};
  for (const part of fmt.formatToParts(now)) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  return {
    year: bag.year,
    month: bag.month,
    day: bag.day,
    hour: bag.hour,
    minute: bag.minute,
    second: bag.second,
  };
}

export function nextJerusalemMidnight(now = new Date()) {
  const today = jerusalemDay(now);
  let lo = now.getTime();
  let hi = lo + 36 * 3600_000;
  while (hi - lo > 250) {
    const mid = Math.floor((lo + hi) / 2);
    if (jerusalemDay(new Date(mid)) === today) lo = mid + 1;
    else hi = mid;
  }
  return new Date(hi);
}

export function prevDay(day) {
  const [y, m, d] = String(day || "").split("-").map(Number);
  if (!y || !m || !d) return day;
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

export function clockPayload(now = new Date()) {
  const day = jerusalemDay(now);
  const midnight = nextJerusalemMidnight(now);
  return {
    tz: TZ,
    day,
    now: now.toISOString(),
    resetsAt: midnight.toISOString(),
    msUntilReset: Math.max(0, midnight.getTime() - now.getTime()),
  };
}

export function capDamage(reported, level) {
  const raw = Math.floor(Number(reported));
  if (!Number.isFinite(raw) || raw < 1) return { ok: false, error: "invalid_damage" };
  const lv = Math.max(1, Math.min(WORLD_BOSS.maxLevel, Math.floor(Number(level) || 1)));
  const cap = Math.min(WORLD_BOSS.maxReported, 500 + lv * 180);
  const damage = Math.min(raw, cap);
  return { ok: true, damage, capped: damage < raw, cap, level: lv };
}

export function contributionTier(share) {
  if (share >= 0.1) return "high";
  if (share >= 0.05) return "mid";
  if (share > 0) return "low";
  return "none";
}

export function killRewards({ damage, totalDamage, rank }) {
  const share = totalDamage > 0 ? damage / totalDamage : 0;
  const tier = contributionTier(share);
  const gold = 80 + Math.round(220 * share) + (rank <= 3 ? (4 - rank) * 40 : 0);
  const experience = 120 + Math.round(300 * share) + (rank <= 3 ? (4 - rank) * 50 : 0);
  const etherit = (tier === "high" ? 3 : (tier === "mid" ? 2 : 1)) + (rank === 1 ? 2 : (rank <= 3 ? 1 : 0));
  return { gold, experience, etherit, share, tier, rank };
}

export function newCycle(now = new Date(), prev = null) {
  const cycle = (prev && prev.cycle ? prev.cycle : 0) + 1;
  return {
    cycle,
    bossId: WORLD_BOSS.id,
    name: WORLD_BOSS.name,
    maxHp: WORLD_BOSS.maxHp,
    hp: WORLD_BOSS.maxHp,
    startedAt: now.toISOString(),
    endsAt: nextJerusalemMidnight(now).toISOString(),
    killedAt: null,
    nextSpawnAt: null,
    status: "alive",
  };
}

export function advanceCycle(state, now = new Date()) {
  if (!state || !state.cycle) return { state: newCycle(now, null), changed: true, reason: "spawn" };
  const t = now.getTime();
  if (state.status === "waiting") {
    const ready = Date.parse(state.nextSpawnAt || 0);
    if (Number.isFinite(ready) && t >= ready) return { state: newCycle(now, state), changed: true, reason: "respawn" };
    return { state, changed: false };
  }
  if (state.status === "dead") {
    const ready = Date.parse(state.nextSpawnAt || 0);
    if (Number.isFinite(ready) && t >= ready) return { state: newCycle(now, state), changed: true, reason: "respawn" };
    return { state, changed: false };
  }
  const ends = Date.parse(state.endsAt || 0);
  if (state.status === "alive" && Number.isFinite(ends) && t >= ends) {
    const fled = {
      ...state,
      status: "fled",
      nextSpawnAt: now.toISOString(),
    };
    // immediately start the next day's boss
    return { state: newCycle(now, fled), changed: true, reason: "fled", previous: fled };
  }
  return { state, changed: false };
}

export function applyHitToState(state, hit, now = new Date()) {
  const next = { ...state, hp: Math.max(0, (state.hp || 0) - hit.damage) };
  if (next.hp <= 0 && state.status === "alive") {
    next.hp = 0;
    next.status = "dead";
    next.killedAt = now.toISOString();
    next.nextSpawnAt = new Date(now.getTime() + WORLD_BOSS.restAfterKillMs).toISOString();
  }
  return next;
}

export function createMemoryStore(seed) {
  const data = {
    state: seed && seed.state ? { ...seed.state } : null,
    hits: Array.isArray(seed && seed.hits) ? seed.hits.map((h) => ({ ...h })) : [],
    lastHitAt: new Map(),
    dayAttempts: new Map(),
  };
  return {
    kind: "memory",
    async loadState() { return data.state ? { ...data.state } : null; },
    async saveState(state) { data.state = state ? { ...state } : null; },
    async loadHits(cycle) { return data.hits.filter((h) => h.cycle === cycle).map((h) => ({ ...h })); },
    async upsertHit(row) {
      const i = data.hits.findIndex((h) => h.cycle === row.cycle && h.playerId === row.playerId);
      if (i >= 0) data.hits[i] = { ...row };
      else data.hits.push({ ...row });
    },
    async getHit(cycle, playerId) {
      return data.hits.find((h) => h.cycle === cycle && h.playerId === playerId) || null;
    },
    lastHitAt: data.lastHitAt,
    dayAttempts: data.dayAttempts,
    async getDayAttempts(playerId, day) {
      return data.dayAttempts.get(day + ":" + playerId) || 0;
    },
    async addDayAttempt(playerId, day) {
      const k = day + ":" + playerId;
      const n = (data.dayAttempts.get(k) || 0) + 1;
      data.dayAttempts.set(k, n);
      return n;
    },
    _data: data,
  };
}

export function createSqlStore(sql) {
  const lastHitAt = new Map();
  return {
    kind: "sql",
    lastHitAt,
    async loadState() {
      const rows = await sql`SELECT * FROM world_boss_state WHERE id = ${"current"}`;
      if (!rows.length) return null;
      const r = rows[0];
      return {
        cycle: Number(r.cycle) || 1,
        bossId: r.boss_id,
        name: r.name,
        maxHp: Number(r.max_hp),
        hp: Number(r.hp),
        startedAt: r.started_at && r.started_at.toISOString ? r.started_at.toISOString() : r.started_at,
        endsAt: r.ends_at && r.ends_at.toISOString ? r.ends_at.toISOString() : r.ends_at,
        killedAt: r.killed_at && r.killed_at.toISOString ? r.killed_at.toISOString() : r.killed_at,
        nextSpawnAt: r.next_spawn_at && r.next_spawn_at.toISOString ? r.next_spawn_at.toISOString() : r.next_spawn_at,
        status: r.status,
      };
    },
    async saveState(state) {
      await sql`
        INSERT INTO world_boss_state (
          id, cycle, boss_id, name, max_hp, hp, started_at, ends_at, killed_at, next_spawn_at, status, updated_at
        ) VALUES (
          ${"current"}, ${state.cycle}, ${state.bossId}, ${state.name}, ${state.maxHp}, ${state.hp},
          ${state.startedAt}, ${state.endsAt}, ${state.killedAt}, ${state.nextSpawnAt}, ${state.status}, NOW()
        )
        ON CONFLICT (id) DO UPDATE SET
          cycle = EXCLUDED.cycle,
          boss_id = EXCLUDED.boss_id,
          name = EXCLUDED.name,
          max_hp = EXCLUDED.max_hp,
          hp = EXCLUDED.hp,
          started_at = EXCLUDED.started_at,
          ends_at = EXCLUDED.ends_at,
          killed_at = EXCLUDED.killed_at,
          next_spawn_at = EXCLUDED.next_spawn_at,
          status = EXCLUDED.status,
          updated_at = NOW()
      `;
    },
    async loadHits(cycle) {
      const rows = await sql`
        SELECT h.player_id, h.player_name, h.damage, h.hits, h.claimed, h.updated_at, p.avatar AS av, p.class_id AS av_class, p.data->'player'->>'gender' AS av_gender, p.data->'player'->>'frame' AS av_frame
        FROM world_boss_hits h LEFT JOIN players p ON p.id = h.player_id
        WHERE h.cycle = ${cycle}
        ORDER BY h.damage DESC, h.updated_at ASC
      `;
      return rows.map((r) => ({
        cycle,
        avatar: rowAvatar(r), frame: rowFrame(r),
        playerId: r.player_id,
        name: r.player_name,
        damage: Number(r.damage) || 0,
        hits: Number(r.hits) || 0,
        claimed: !!r.claimed,
      }));
    },
    async getHit(cycle, playerId) {
      const rows = await sql`
        SELECT player_id, player_name, damage, hits, claimed
        FROM world_boss_hits WHERE cycle = ${cycle} AND player_id = ${playerId}
      `;
      if (!rows.length) return null;
      const r = rows[0];
      return {
        cycle,
        playerId: r.player_id,
        name: r.player_name,
        damage: Number(r.damage) || 0,
        hits: Number(r.hits) || 0,
        claimed: !!r.claimed,
      };
    },
    async upsertHit(row) {
      await sql`
        INSERT INTO world_boss_hits (cycle, player_id, player_name, damage, hits, claimed, updated_at)
        VALUES (${row.cycle}, ${row.playerId}, ${row.name}, ${row.damage}, ${row.hits}, ${!!row.claimed}, NOW())
        ON CONFLICT (cycle, player_id) DO UPDATE SET
          player_name = EXCLUDED.player_name,
          damage = EXCLUDED.damage,
          hits = EXCLUDED.hits,
          claimed = EXCLUDED.claimed,
          updated_at = NOW()
      `;
    },
    async getDayAttempts(playerId, day) {
      const rows = await sql`
        SELECT hits FROM world_boss_day_attempts WHERE day = ${day} AND player_id = ${playerId}
      `;
      return rows.length ? Number(rows[0].hits) || 0 : 0;
    },
    async addDayAttempt(playerId, day) {
      const rows = await sql`
        INSERT INTO world_boss_day_attempts (day, player_id, hits, updated_at)
        VALUES (${day}, ${playerId}, 1, NOW())
        ON CONFLICT (day, player_id) DO UPDATE SET hits = world_boss_day_attempts.hits + 1, updated_at = NOW()
        RETURNING hits
      `;
      return Number(rows[0].hits) || 1;
    },
  };
}

export async function initWorldBossTables(sql) {
  if (!sql) return;
  await sql`
    CREATE TABLE IF NOT EXISTS world_boss_state (
      id TEXT PRIMARY KEY,
      cycle INTEGER NOT NULL,
      boss_id TEXT NOT NULL,
      name TEXT NOT NULL,
      max_hp BIGINT NOT NULL,
      hp BIGINT NOT NULL,
      started_at TIMESTAMPTZ NOT NULL,
      ends_at TIMESTAMPTZ NOT NULL,
      killed_at TIMESTAMPTZ,
      next_spawn_at TIMESTAMPTZ,
      status TEXT NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS world_boss_hits (
      cycle INTEGER NOT NULL,
      player_id UUID NOT NULL,
      player_name TEXT NOT NULL,
      damage BIGINT NOT NULL DEFAULT 0,
      hits INTEGER NOT NULL DEFAULT 0,
      claimed BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (cycle, player_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS world_boss_day_attempts (
      day TEXT NOT NULL,
      player_id UUID NOT NULL,
      hits INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (day, player_id)
    )
  `;
}

async function ensureLive(store, now) {
  let state = await store.loadState();
  const adv = advanceCycle(state, now);
  if (adv.changed) await store.saveState(adv.state);
  return adv.state;
}

function publicView(state, hits, me, now) {
  const board = [...hits].sort((a, b) => b.damage - a.damage || String(a.name).localeCompare(String(b.name)));
  const total = board.reduce((s, h) => s + (h.damage || 0), 0);
  const day = jerusalemDay(now);
  return {
    ok: true,
    tz: TZ,
    day,
    clock: clockPayload(now),
    boss: {
      id: state.bossId,
      name: state.name,
      cycle: state.cycle,
      hp: state.hp,
      maxHp: state.maxHp,
      status: state.status,
      startedAt: state.startedAt,
      endsAt: state.endsAt,
      killedAt: state.killedAt,
      nextSpawnAt: state.nextSpawnAt,
    },
    attemptsPerDay: WORLD_BOSS.attemptsPerDay,
    leaderboard: board.slice(0, 10).map((h, i) => ({
      rank: i + 1,
      name: h.name,
      avatar: h.avatar || null,
      frame: h.frame || null,
      damage: h.damage,
      hits: h.hits,
    })),
    totalDamage: total,
    me: me ? {
      damage: me.damage,
      hits: me.hits,
      attemptsLeft: Math.max(0, WORLD_BOSS.attemptsPerDay - (me._dayHits != null ? me._dayHits : me.hits || 0)),
      claimed: !!me.claimed,
      rank: board.findIndex((h) => h.playerId === me.playerId) + 1,
    } : { attemptsLeft: WORLD_BOSS.attemptsPerDay, damage: 0, hits: 0, claimed: false, rank: 0 },
  };
}

function dayHits(me, day, now, state) {
  // Attempts are per Jerusalem day. We store only per-cycle hit counts.
  // If a cycle started today, use this cycle's hits (cycles don't cross a day except kill-respawn).
  // For simplicity attempts are per cycle, capped also by attemptsPerDay — and we use hits on the current cycle
  // plus we rely on one main cycle per day. If a second cycle starts same day after a kill, remaining attempts carry
  // via a field: we will count hits on all cycles whose startedAt day === today in the store when available.
  return me._dayHits != null ? me._dayHits : (me.hits || 0);
}

export async function getWorldBoss(store, { playerId, now } = {}) {
  const t = now || new Date();
  const state = await ensureLive(store, t);
  const hits = await store.loadHits(state.cycle);
  let me = playerId ? hits.find((h) => h.playerId === playerId) || { playerId, damage: 0, hits: 0, claimed: false } : null;
  if (me && store.getDayAttempts) me._dayHits = await store.getDayAttempts(playerId, jerusalemDay(t));
  return publicView(state, hits, me, t);
}

export async function recordHit(store, { playerId, name, damage, level, now, bonusPct } = {}) {
  const t = now || new Date();
  if (!playerId || typeof playerId !== "string") return { ok: false, status: 400, error: "need_player" };
  const hero = typeof name === "string" ? name.trim().slice(0, 20) : "";
  if (!hero) return { ok: false, status: 400, error: "need_name" };
  const capped = capDamage(damage, level);
  if (!capped.ok) return { ok: false, status: 400, error: capped.error };
  const last = store.lastHitAt.get(playerId) || 0;
  if (t.getTime() - last < WORLD_BOSS.minHitGapMs) {
    return { ok: false, status: 429, error: "too_fast" };
  }
  const state = await ensureLive(store, t);
  if (state.status !== "alive") {
    return { ok: false, status: 409, error: "boss_unavailable", view: await getWorldBoss(store, { playerId, now: t }) };
  }
  const day = jerusalemDay(t);
  const usedToday = store.getDayAttempts ? (await store.getDayAttempts(playerId, day)) : 0;
  const existing = await store.getHit(state.cycle, playerId);
  if (usedToday >= WORLD_BOSS.attemptsPerDay) {
    return { ok: false, status: 409, error: "no_attempts", view: await getWorldBoss(store, { playerId, now: t }) };
  }
  // Пантеон (до 50%) + событие «Ярость Титанов» (до 100%)
  const bonus = Math.max(0, Math.min(150, Number(bonusPct) || 0));
  const boosted = Math.round(capped.damage * (1 + bonus / 100));
  const dealt = Math.min(boosted, state.hp);
  if (dealt < 1) return { ok: false, status: 409, error: "boss_unavailable" };
  const row = {
    cycle: state.cycle,
    playerId,
    name: hero,
    damage: (existing ? existing.damage : 0) + dealt,
    hits: (existing ? existing.hits : 0) + 1,
    claimed: existing ? !!existing.claimed : false,
  };
  const next = applyHitToState(state, { damage: dealt }, t);
  await store.upsertHit(row);
  if (store.addDayAttempt) await store.addDayAttempt(playerId, day);
  await store.saveState(next);
  store.lastHitAt.set(playerId, t.getTime());
  const view = await getWorldBoss(store, { playerId, now: t });
  return { ok: true, damage: dealt, capped: capped.capped, killed: next.status === "dead" && state.status === "alive", view };
}

export async function claimKillReward(store, { playerId, now } = {}) {
  const t = now || new Date();
  if (!playerId) return { ok: false, status: 400, error: "need_player" };
  const state = await store.loadState();
  if (!state) return { ok: false, status: 404, error: "no_boss" };
  // Claim against the latest dead cycle: if current is dead, use it; if already respawned, cannot claim old unless we kept it.
  // We only keep current cycle hits. So claim must happen while status is dead (before respawn).
  if (state.status !== "dead") {
    return { ok: false, status: 409, error: "not_kill_window" };
  }
  const hits = await store.loadHits(state.cycle);
  const me = hits.find((h) => h.playerId === playerId);
  if (!me || me.damage < 1) return { ok: false, status: 409, error: "no_participation" };
  if (me.claimed) return { ok: false, status: 409, error: "already_claimed" };
  const board = [...hits].sort((a, b) => b.damage - a.damage);
  const rank = board.findIndex((h) => h.playerId === playerId) + 1;
  const total = board.reduce((s, h) => s + h.damage, 0);
  const rewards = killRewards({ damage: me.damage, totalDamage: total, rank });
  me.claimed = true;
  await store.upsertHit(me);
  return { ok: true, rewards, cycle: state.cycle, view: await getWorldBoss(store, { playerId, now: t }) };
}

export async function handleClock(req, res, { send, url }) {
  return send(req, res, 200, clockPayload(new Date()));
}

export async function handleWorldBoss(req, res, ctx) {
  const { method, reqPath, send, readBody, bearerToken, sql, store: given, isUuid, getSessionUser, playerIdForUser, clientIp, allowWrite } = ctx;
  const store = given || (sql ? createSqlStore(sql) : createMemoryStore());
  const now = new Date();
  if (method === "GET" && (reqPath === "/api/world-boss" || reqPath === "/api/world-boss/")) {
    const qid = ctx.url && ctx.url.searchParams ? ctx.url.searchParams.get("playerId") : null;
    const playerId = (await resolveHero(ctx, req, qid)).id;
    const view = await getWorldBoss(store, { playerId, now });
    return send(req, res, 200, view);
  }
  if (method === "POST" && (reqPath === "/api/world-boss/hit" || reqPath === "/api/world-boss/claim")) {
    if (allowWrite && !allowWrite(clientIp(req))) {
      return send(req, res, 429, { error: "Too many requests" });
    }
    const body = await readBody(req);
    const who = await resolveHero(ctx, req, body && body.playerId);
    const playerId = who.id;
    const level = sql ? who.level : body && body.level;
    const name = sql ? who.name : body && body.name;
    if (reqPath.endsWith("/hit")) {
      const bonusPct = ctx.damageBonus && playerId ? await ctx.damageBonus(playerId).catch(() => 0) : 0;
      const result = await withLock("world-boss", () => recordHit(store, {
        playerId,
        bonusPct,
        name,
        damage: body && body.damage,
        level,
        now,
      }));
      if (result.ok && result.killed && ctx.onEvent) {
        try { await ctx.onEvent({ kind: "boss_kill", playerId, name }); } catch { /* ignore */ }
      }
      return send(req, res, result.ok ? 200 : (result.status || 400), result);
    }
    const result = await withLock("world-boss", () => claimKillReward(store, { playerId, now }));
    if (result.ok) await etherMove(sql, playerId, "boss:" + result.cycle, "boss", result.rewards.etherit);
    return send(req, res, result.ok ? 200 : (result.status || 400), result);
  }
  return send(req, res, 404, { error: "Not found" });
}
