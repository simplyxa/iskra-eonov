// Рейд Пантеона: один босс (Кронос) с пятью сложностями.
// Здоровье босса общее для Пантеона и сбрасывается каждую неделю (понедельник, полночь Иерусалима).
// Следующая сложность открывается навсегда, когда Пантеон убил босса предыдущей.
// Сундуки на каждой сложности выдаются за личный урон (три порога) и за победу над боссом.
import { jerusalemDay } from "./world-boss.js";

export const RAID = {
  bossId: "kronos",
  name: "Кронос, Пожиратель Времён",
  attemptsPerDay: 3,
  minHitGapMs: 8000,
  maxLevel: 80,
  minMembersForHp: 3,
  tiers: [
    { id: "normal", name: "Обычная", hpPer: 6000, chestMul: 1 },
    { id: "hard", name: "Сложная", hpPer: 15000, chestMul: 2.2 },
    { id: "heroic", name: "Героическая", hpPer: 30000, chestMul: 4.5 },
    { id: "mythic", name: "Мифическая", hpPer: 52000, chestMul: 8 },
    { id: "hell", name: "Адская", hpPer: 85000, chestMul: 14 },
  ],
  // личный урон для трёх сундуков (умножается на chestMul сложности)
  chestBase: [1500, 5000, 12000],
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ключ недели: дата понедельника по Иерусалиму
export function raidWeek(now = new Date()) {
  const day = jerusalemDay(now);
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const wd = (dt.getUTCDay() + 6) % 7; // 0 = понедельник
  dt.setUTCDate(dt.getUTCDate() - wd);
  return dt.toISOString().slice(0, 10);
}

// примерное время сброса: следующий понедельник 00:00 по Иерусалиму
export function nextReset(now = new Date()) {
  const week = raidWeek(now);
  let t = now.getTime();
  for (let i = 0; i < 8 * 24; i += 1) {
    t += 3600_000;
    if (raidWeek(new Date(t)) !== week) {
      // уточняем до минуты назад
      let lo = t - 3600_000;
      let hi = t;
      while (hi - lo > 60_000) {
        const mid = Math.floor((lo + hi) / 2);
        if (raidWeek(new Date(mid)) === week) lo = mid; else hi = mid;
      }
      return new Date(hi);
    }
  }
  return new Date(now.getTime() + 7 * 86400_000);
}

export function capDamage(reported, level, tier) {
  const raw = Math.floor(Number(reported));
  if (!Number.isFinite(raw) || raw < 1) return { ok: false, error: "invalid_damage" };
  const lv = clamp(Math.floor(Number(level) || 1), 1, RAID.maxLevel);
  // потолок = здоровье Кроноса в одном бою (как на клиенте) + 10% запаса
  const mul = [1, 1.35, 1.8, 2.4, 3.2][clamp(tier | 0, 0, 4)];
  const cap = Math.round((3000 + lv * 180) * mul * 1.1);
  return { ok: true, damage: Math.min(raw, cap), capped: raw > cap, cap, level: lv };
}

export function chestNeed(tier, c) {
  return Math.round(RAID.chestBase[c] * RAID.tiers[tier].chestMul);
}

// содержимое сундука: c = 0,1,2 — сундуки за урон, "kill" — за победу над боссом
export function chestReward(tier, c, level) {
  const t = clamp(tier | 0, 0, 4);
  const L = clamp(Math.floor(Number(level) || 1), 1, RAID.maxLevel);
  if (c === "kill") {
    return {
      gold: (60 + L * 8) * (t + 1) * 2,
      etherit: 3 + 2 * t,
      gear: ["epic", "epic", "legendary", "legendary", "mythic"][t],
      gem: { grade: clamp(t + 2, 1, 5), n: 2 },
      herbs: 3 + t,
      seal: t >= 3 ? 1 : 0,
      frame: t === 4 ? "raid_kronos" : null,
    };
  }
  const k = clamp(c | 0, 0, 2);
  return {
    gold: (40 + L * 6) * (t + 1) * (k + 1),
    etherit: k + 1 + t,
    gear: k === 2 ? ["rare", "epic", "epic", "legendary", "legendary"][t] : null,
    gem: k >= 1 ? { grade: clamp(t + 1 + (k === 2 ? 1 : 0), 1, 5), n: k } : null,
    herbs: k === 0 ? 2 + t : 0,
    seal: 0,
    frame: null,
  };
}

// ---------- хранилища ----------

export function createMemoryStore() {
  const d = { progress: new Map(), bosses: new Map(), hits: new Map(), days: new Map() };
  const bk = (pid, week, tier) => `${pid}|${week}|${tier}`;
  return {
    kind: "memory",
    lastHitAt: new Map(),
    async getProgress(pid) { return d.progress.get(pid) || 0; },
    async setProgress(pid, v) { d.progress.set(pid, v); },
    async getBoss(pid, week, tier) { const b = d.bosses.get(bk(pid, week, tier)); return b ? { ...b } : null; },
    async saveBoss(pid, week, tier, b) { d.bosses.set(bk(pid, week, tier), { ...b }); },
    async hits(pid, week, tier) {
      return [...d.hits.values()].filter((h) => h.pantheonId === pid && h.week === week && h.tier === tier).map((h) => ({ ...h }));
    },
    async getHit(pid, week, tier, playerId) { const h = d.hits.get(bk(pid, week, tier) + "|" + playerId); return h ? { ...h } : null; },
    async upsertHit(row) { d.hits.set(bk(row.pantheonId, row.week, row.tier) + "|" + row.playerId, { ...row }); },
    async dayAttempts(playerId, day) { return d.days.get(day + "|" + playerId) || 0; },
    async addDayAttempt(playerId, day) { const k = day + "|" + playerId; d.days.set(k, (d.days.get(k) || 0) + 1); return d.days.get(k); },
  };
}

export async function initRaidTables(sql) {
  if (!sql) return;
  await sql`
    CREATE TABLE IF NOT EXISTS raid_progress (
      pantheon_id INTEGER PRIMARY KEY,
      max_tier INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS raid_boss (
      pantheon_id INTEGER NOT NULL,
      week TEXT NOT NULL,
      tier INTEGER NOT NULL,
      max_hp BIGINT NOT NULL,
      hp BIGINT NOT NULL,
      killed_at TIMESTAMPTZ,
      PRIMARY KEY (pantheon_id, week, tier)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS raid_hits (
      pantheon_id INTEGER NOT NULL,
      week TEXT NOT NULL,
      tier INTEGER NOT NULL,
      player_id UUID NOT NULL,
      player_name TEXT NOT NULL,
      damage BIGINT NOT NULL DEFAULT 0,
      hits INTEGER NOT NULL DEFAULT 0,
      chests INTEGER NOT NULL DEFAULT 0,
      kill_claimed BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (pantheon_id, week, tier, player_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS raid_day_attempts (
      day TEXT NOT NULL,
      player_id UUID NOT NULL,
      hits INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, player_id)
    )
  `;
}

export function createSqlStore(sql) {
  const iso = (v) => (v && v.toISOString ? v.toISOString() : v || null);
  const hitRow = (r) => ({
    pantheonId: Number(r.pantheon_id), week: r.week, tier: Number(r.tier), playerId: r.player_id, name: r.player_name,
    damage: Number(r.damage) || 0, hits: Number(r.hits) || 0, chests: Number(r.chests) || 0, killClaimed: !!r.kill_claimed,
  });
  return {
    kind: "sql",
    lastHitAt: new Map(),
    async getProgress(pid) {
      const r = await sql`SELECT max_tier FROM raid_progress WHERE pantheon_id = ${pid}`;
      return r.length ? Number(r[0].max_tier) || 0 : 0;
    },
    async setProgress(pid, v) {
      await sql`INSERT INTO raid_progress (pantheon_id, max_tier, updated_at) VALUES (${pid}, ${v}, NOW())
        ON CONFLICT (pantheon_id) DO UPDATE SET max_tier = GREATEST(raid_progress.max_tier, EXCLUDED.max_tier), updated_at = NOW()`;
    },
    async getBoss(pid, week, tier) {
      const r = await sql`SELECT * FROM raid_boss WHERE pantheon_id = ${pid} AND week = ${week} AND tier = ${tier}`;
      return r.length ? { maxHp: Number(r[0].max_hp), hp: Number(r[0].hp), killedAt: iso(r[0].killed_at) } : null;
    },
    async saveBoss(pid, week, tier, b) {
      await sql`INSERT INTO raid_boss (pantheon_id, week, tier, max_hp, hp, killed_at)
        VALUES (${pid}, ${week}, ${tier}, ${b.maxHp}, ${b.hp}, ${b.killedAt})
        ON CONFLICT (pantheon_id, week, tier) DO UPDATE SET hp = EXCLUDED.hp, killed_at = EXCLUDED.killed_at`;
    },
    async hits(pid, week, tier) {
      const r = await sql`SELECT * FROM raid_hits WHERE pantheon_id = ${pid} AND week = ${week} AND tier = ${tier} ORDER BY damage DESC`;
      return r.map(hitRow);
    },
    async getHit(pid, week, tier, playerId) {
      const r = await sql`SELECT * FROM raid_hits WHERE pantheon_id = ${pid} AND week = ${week} AND tier = ${tier} AND player_id = ${playerId}`;
      return r.length ? hitRow(r[0]) : null;
    },
    async upsertHit(row) {
      await sql`INSERT INTO raid_hits (pantheon_id, week, tier, player_id, player_name, damage, hits, chests, kill_claimed, updated_at)
        VALUES (${row.pantheonId}, ${row.week}, ${row.tier}, ${row.playerId}, ${row.name}, ${row.damage}, ${row.hits}, ${row.chests || 0}, ${!!row.killClaimed}, NOW())
        ON CONFLICT (pantheon_id, week, tier, player_id) DO UPDATE SET
          player_name = EXCLUDED.player_name, damage = EXCLUDED.damage, hits = EXCLUDED.hits,
          chests = EXCLUDED.chests, kill_claimed = EXCLUDED.kill_claimed, updated_at = NOW()`;
    },
    async dayAttempts(playerId, day) {
      const r = await sql`SELECT hits FROM raid_day_attempts WHERE day = ${day} AND player_id = ${playerId}`;
      return r.length ? Number(r[0].hits) || 0 : 0;
    },
    async addDayAttempt(playerId, day) {
      const r = await sql`INSERT INTO raid_day_attempts (day, player_id, hits) VALUES (${day}, ${playerId}, 1)
        ON CONFLICT (day, player_id) DO UPDATE SET hits = raid_day_attempts.hits + 1 RETURNING hits`;
      return Number(r[0].hits) || 1;
    },
  };
}

// ---------- логика ----------

const fail = (status, error, extra) => ({ ok: false, status, error, ...(extra || {}) });

async function ensureBoss(store, member, week, tier) {
  let b = await store.getBoss(member.pantheonId, week, tier);
  if (!b) {
    const maxHp = RAID.tiers[tier].hpPer * Math.max(RAID.minMembersForHp, member.count || 1);
    b = { maxHp, hp: maxHp, killedAt: null };
    await store.saveBoss(member.pantheonId, week, tier, b);
  }
  return b;
}

// member: { pantheonId, pantheonName, count, playerName } или null
export async function getRaid(store, { playerId, member, now }) {
  const t = now || new Date();
  const out = {
    ok: true,
    boss: { id: RAID.bossId, name: RAID.name },
    attemptsPerDay: RAID.attemptsPerDay,
    tiers: RAID.tiers.map((x, i) => ({ i, id: x.id, name: x.name })),
  };
  if (!member) return { ...out, member: false };
  const week = raidWeek(t);
  const maxTier = await store.getProgress(member.pantheonId);
  const used = playerId ? await store.dayAttempts(playerId, jerusalemDay(t)) : 0;
  const tiers = [];
  for (let i = 0; i < RAID.tiers.length; i += 1) {
    const info = RAID.tiers[i];
    const unlocked = i <= maxTier;
    const row = { i, id: info.id, name: info.name, unlocked, chestNeed: RAID.chestBase.map((_, c) => chestNeed(i, c)) };
    if (unlocked) {
      const b = await ensureBoss(store, member, week, i);
      const hits = await store.hits(member.pantheonId, week, i);
      const me = hits.find((h) => h.playerId === playerId) || null;
      Object.assign(row, {
        hp: b.hp, maxHp: b.maxHp, killed: !!b.killedAt, killedAt: b.killedAt,
        myDamage: me ? me.damage : 0,
        chests: me ? me.chests : 0,
        killClaimed: me ? me.killClaimed : false,
        top: hits.slice(0, 10).map((h) => ({ name: h.name, damage: h.damage, me: h.playerId === playerId })),
        total: hits.reduce((s, h) => s + h.damage, 0),
      });
    }
    tiers.push(row);
  }
  return {
    ...out,
    member: true,
    pantheon: { id: member.pantheonId, name: member.pantheonName, count: member.count },
    week,
    resetsAt: nextReset(t).toISOString(),
    maxTier,
    attemptsLeft: Math.max(0, RAID.attemptsPerDay - used),
    tiers,
  };
}

export async function recordHit(store, { playerId, member, tier, damage, level, name, now }) {
  const t = now || new Date();
  if (!playerId) return fail(400, "need_player");
  if (!member) return fail(403, "not_member");
  const ti = Math.floor(Number(tier));
  if (!(ti >= 0 && ti < RAID.tiers.length)) return fail(400, "bad_tier");
  const maxTier = await store.getProgress(member.pantheonId);
  if (ti > maxTier) return fail(409, "tier_locked");
  const capped = capDamage(damage, level, ti);
  if (!capped.ok) return fail(400, capped.error);
  const last = store.lastHitAt.get(playerId) || 0;
  if (t.getTime() - last < RAID.minHitGapMs) return fail(429, "too_fast");
  const day = jerusalemDay(t);
  if ((await store.dayAttempts(playerId, day)) >= RAID.attemptsPerDay) return fail(409, "no_attempts");
  const week = raidWeek(t);
  const b = await ensureBoss(store, member, week, ti);
  if (b.killedAt || b.hp <= 0) return fail(409, "boss_dead");
  const dealt = Math.min(capped.damage, b.hp);
  const prev = await store.getHit(member.pantheonId, week, ti, playerId);
  const hero = String(name || member.playerName || "Герой").trim().slice(0, 20) || "Герой";
  await store.upsertHit({
    pantheonId: member.pantheonId, week, tier: ti, playerId, name: hero,
    damage: (prev ? prev.damage : 0) + dealt, hits: (prev ? prev.hits : 0) + 1,
    chests: prev ? prev.chests : 0, killClaimed: prev ? prev.killClaimed : false,
  });
  b.hp -= dealt;
  let killed = false;
  if (b.hp <= 0) {
    b.hp = 0;
    b.killedAt = t.toISOString();
    killed = true;
    if (ti + 1 < RAID.tiers.length && ti + 1 > maxTier) await store.setProgress(member.pantheonId, ti + 1);
  }
  await store.saveBoss(member.pantheonId, week, ti, b);
  await store.addDayAttempt(playerId, day);
  store.lastHitAt.set(playerId, t.getTime());
  return { ok: true, damage: dealt, capped: capped.capped, killed, tierName: RAID.tiers[ti].name, view: await getRaid(store, { playerId, member, now: t }) };
}

export async function claimChest(store, { playerId, member, tier, chest, level, now }) {
  const t = now || new Date();
  if (!playerId) return fail(400, "need_player");
  if (!member) return fail(403, "not_member");
  const ti = Math.floor(Number(tier));
  if (!(ti >= 0 && ti < RAID.tiers.length)) return fail(400, "bad_tier");
  const week = raidWeek(t);
  const me = await store.getHit(member.pantheonId, week, ti, playerId);
  if (!me || me.damage < 1) return fail(409, "no_participation");
  let reward;
  if (chest === "kill") {
    const b = await store.getBoss(member.pantheonId, week, ti);
    if (!b || !b.killedAt) return fail(409, "not_killed");
    if (me.killClaimed) return fail(409, "already_claimed");
    me.killClaimed = true;
    reward = chestReward(ti, "kill", level);
  } else {
    const c = Math.floor(Number(chest));
    if (!(c >= 0 && c < 3)) return fail(400, "bad_chest");
    if (me.damage < chestNeed(ti, c)) return fail(409, "not_enough_damage");
    if (me.chests & (1 << c)) return fail(409, "already_claimed");
    me.chests |= 1 << c;
    reward = chestReward(ti, c, level);
  }
  await store.upsertHit(me);
  return { ok: true, reward, view: await getRaid(store, { playerId, member, now: t }) };
}

export async function handleRaid(req, res, ctx) {
  const { method, reqPath, send, readBody, bearerToken, sql, isUuid, getSessionUser, playerIdForUser, clientIp, allowWrite, url } = ctx;
  const store = ctx.store || (sql ? createSqlStore(sql) : createMemoryStore());
  const route = reqPath.replace(/\/+$/, "");
  const now = new Date();
  const reply = (r) => send(req, res, r.ok ? 200 : (r.status || 400), r);
  const resolve = async (pid) => (pid && ctx.memberOf ? await ctx.memberOf(pid) : null);
  if (method === "GET" && route === "/api/raid") {
    const q = url && url.searchParams ? url.searchParams.get("playerId") : null;
    const playerId = isUuid && isUuid(q) ? q : null;
    return reply(await getRaid(store, { playerId, member: await resolve(playerId), now }));
  }
  if (method === "POST" && (route === "/api/raid/hit" || route === "/api/raid/claim")) {
    if (allowWrite && !allowWrite(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = (await readBody(req)) || {};
    let playerId = isUuid && isUuid(body.playerId) ? body.playerId : null;
    if (!playerId && getSessionUser && sql) {
      const session = await getSessionUser(sql, bearerToken(req));
      if (session && !session.bannedAt) playerId = await playerIdForUser(sql, session.userId);
    }
    const member = await resolve(playerId);
    if (route === "/api/raid/hit") {
      const r = await recordHit(store, { playerId, member, tier: body.tier, damage: body.damage, level: body.level, name: body.name, now });
      if (r.ok && r.killed && ctx.onEvent && Number(body.tier) >= 1) {
        try { await ctx.onEvent({ kind: "raid_kill", playerId, name: member.pantheonName, detail: r.tierName }); } catch { /* ignore */ }
      }
      return reply(r);
    }
    return reply(await claimChest(store, { playerId, member, tier: body.tier, chest: body.chest === "kill" ? "kill" : body.chest, level: body.level, now }));
  }
  return send(req, res, 404, { error: "Not found" });
}
