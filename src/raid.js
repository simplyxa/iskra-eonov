import { etherMove } from "./ether.js";
import { resolveHero } from "./identity.js";
import { withLock } from "./lock.js";
// Рейд Пантеона: один босс (Кронос) с пятью сложностями.
// Здоровье босса общее для Пантеона и сбрасывается каждый день в 00:00 UTC.
// Следующая сложность открывается навсегда, когда Пантеон убил босса предыдущей.
// Бить босса можно ключами: до 2, один восстанавливается каждые 6 часов (сброс босса ключи не трогает).
// Сундуки за личный урон забираются после сброса; если Пантеон убил босса, все бившие получают их в двойном размере.
export const RAID = {
  bossId: "kronos",
  name: "Кронос, Пожиратель Времён",
  maxKeys: 2,
  keyRegenMs: 6 * 3600_000,
  claimDays: 14,
  minHitGapMs: 8000,
  maxLevel: 80,
  minMembersForHp: 2,
  tiers: [
    { id: "normal", name: "Обычная", hpPer: 80000 },
    { id: "hard", name: "Сложная", hpPer: 160000 },
    { id: "heroic", name: "Героическая", hpPer: 280000 },
    { id: "mythic", name: "Мифическая", hpPer: 450000 },
    { id: "hell", name: "Адская", hpPer: 700000 },
  ],
  // личный урон за день для трёх сундуков: доля от здоровья Кроноса на одного участника
  chestPct: [0.15, 0.5, 1.0],
  // потолок урона за один бой в «единицах боя» (здоровье прежнего Кроноса этого уровня):
  // бой идёт до гибели героя, Кронос свирепеет каждую минуту, поэтому урон ограничен временем
  fightCapUnits: [60, 40, 25, 15, 10],
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ключ дня рейда: дата по UTC
export function raidDay(now = new Date()) {
  return now.toISOString().slice(0, 10);
}
export const raidWeek = raidDay; // старое имя

// следующий сброс: ближайшая полночь UTC
export function nextReset(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return d;
}

// ключи: до maxKeys (при своевременной трате до 4 боёв в сутки), один восстанавливается каждые keyRegenMs
export function keysState(row, now = new Date()) {
  const t = now.getTime();
  if (!row) return { keys: RAID.maxKeys, ts: t };
  let keys = clamp(Math.floor(Number(row.keys) || 0), 0, RAID.maxKeys);
  let ts = Number(row.ts) || t;
  if (keys >= RAID.maxKeys) return { keys: RAID.maxKeys, ts };
  const n = Math.floor(Math.max(0, t - ts) / RAID.keyRegenMs);
  keys = Math.min(RAID.maxKeys, keys + n);
  ts = keys >= RAID.maxKeys ? t : ts + n * RAID.keyRegenMs;
  return { keys, ts };
}
function nextKeyAt(st) {
  return st.keys >= RAID.maxKeys ? null : new Date(st.ts + RAID.keyRegenMs).toISOString();
}

export function capDamage(reported, level, tier) {
  const raw = Math.floor(Number(reported));
  if (!Number.isFinite(raw) || raw < 1) return { ok: false, error: "invalid_damage" };
  const lv = clamp(Math.floor(Number(level) || 1), 1, RAID.maxLevel);
  const t = clamp(tier | 0, 0, 4);
  const mul = [1, 1.35, 1.8, 2.4, 3.2][t];
  const cap = Math.round((3000 + lv * 180) * mul * RAID.fightCapUnits[t]);
  return { ok: true, damage: Math.min(raw, cap), capped: raw > cap, cap, level: lv };
}

export function chestNeed(tier, c) {
  return Math.round(RAID.tiers[tier].hpPer * RAID.chestPct[c] / 100) * 100;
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

// все сундуки дня на одной сложности: открытые (по урону) ещё не забранные, ×2 при победе
export function dayReward(tier, damage, openedMask, killed, level) {
  const t = clamp(tier | 0, 0, 4);
  const mul = killed ? 2 : 1;
  const out = { gold: 0, etherit: 0, gear: [], gems: [], herbs: 0, seal: 0, frame: null, chests: 0, mul };
  for (let c = 0; c < 3; c += 1) {
    if (damage < chestNeed(t, c) || (openedMask & (1 << c))) continue;
    const r = chestReward(t, c, level);
    out.chests += 1;
    out.gold += r.gold * mul;
    out.etherit += r.etherit * mul;
    out.herbs += r.herbs * mul;
    for (let m = 0; m < mul; m += 1) if (r.gear) out.gear.push(r.gear);
    if (r.gem) out.gems.push({ grade: r.gem.grade, n: r.gem.n * mul });
  }
  if (killed && damage > 0) {
    if (t >= 3) out.seal = 1;
    if (t === 4) out.frame = "raid_kronos";
  }
  return out;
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
    async getKeys(playerId) { const k = d.keys && d.keys.get(playerId); return k ? { ...k } : null; },
    async saveKeys(playerId, st) { if (!d.keys) d.keys = new Map(); d.keys.set(playerId, { keys: st.keys, ts: st.ts }); },
    async pending(playerId, today, fromDay) {
      return [...d.hits.values()].filter((h) => h.playerId === playerId && h.week < today && h.week >= fromDay && h.damage > 0 && !h.killClaimed).map((h) => ({ ...h }));
    },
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
    CREATE TABLE IF NOT EXISTS raid_keys (
      player_id UUID PRIMARY KEY,
      keys INTEGER NOT NULL,
      ts BIGINT NOT NULL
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
    async getKeys(playerId) {
      const r = await sql`SELECT keys, ts FROM raid_keys WHERE player_id = ${playerId}`;
      return r.length ? { keys: Number(r[0].keys), ts: Number(r[0].ts) } : null;
    },
    async saveKeys(playerId, st) {
      await sql`INSERT INTO raid_keys (player_id, keys, ts) VALUES (${playerId}, ${st.keys}, ${st.ts})
        ON CONFLICT (player_id) DO UPDATE SET keys = EXCLUDED.keys, ts = EXCLUDED.ts`;
    },
    async pending(playerId, today, fromDay) {
      const r = await sql`SELECT * FROM raid_hits WHERE player_id = ${playerId} AND week < ${today} AND week >= ${fromDay}
        AND damage > 0 AND kill_claimed = FALSE ORDER BY week, tier`;
      return r.map(hitRow);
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

function fromDayOf(now) {
  return raidDay(new Date(now.getTime() - RAID.claimDays * 86400_000));
}

async function readKeys(store, playerId, now) {
  return keysState(await store.getKeys(playerId), now);
}

// награды прошлых дней, которые ещё не забраны
async function pendingList(store, playerId, now) {
  if (!playerId || !store.pending) return [];
  const rows = await store.pending(playerId, raidDay(now), fromDayOf(now));
  const out = [];
  for (const h of rows) {
    const b = await store.getBoss(h.pantheonId, h.week, h.tier);
    const killed = !!(b && b.killedAt);
    let chests = 0;
    for (let c = 0; c < 3; c += 1) if (h.damage >= chestNeed(h.tier, c) && !(h.chests & (1 << c))) chests += 1;
    out.push({ day: h.week, tier: h.tier, tierName: RAID.tiers[h.tier].name, damage: h.damage, chests, killed });
  }
  return out;
}

// member: { pantheonId, pantheonName, count, playerName } или null
export async function getRaid(store, { playerId, member, now }) {
  const t = now || new Date();
  const out = {
    ok: true,
    boss: { id: RAID.bossId, name: RAID.name },
    maxKeys: RAID.maxKeys,
    keyRegenMs: RAID.keyRegenMs,
    tiers: RAID.tiers.map((x, i) => ({ i, id: x.id, name: x.name })),
  };
  const pending = await pendingList(store, playerId, t);
  if (!member) return { ...out, member: false, pending };
  const day = raidDay(t);
  const maxTier = await store.getProgress(member.pantheonId);
  const ks = playerId ? await readKeys(store, playerId, t) : { keys: RAID.maxKeys, ts: t.getTime() };
  const tiers = [];
  for (let i = 0; i < RAID.tiers.length; i += 1) {
    const info = RAID.tiers[i];
    const unlocked = i <= maxTier;
    const row = { i, id: info.id, name: info.name, unlocked, chestNeed: RAID.chestPct.map((_, c) => chestNeed(i, c)) };
    if (unlocked) {
      const b = await ensureBoss(store, member, day, i);
      const hits = await store.hits(member.pantheonId, day, i);
      const me = hits.find((h) => h.playerId === playerId) || null;
      Object.assign(row, {
        hp: b.hp, maxHp: b.maxHp, killed: !!b.killedAt, killedAt: b.killedAt,
        myDamage: me ? me.damage : 0,
        chests: me ? me.chests : 0,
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
    day,
    resetsAt: nextReset(t).toISOString(),
    maxTier,
    keys: ks.keys,
    nextKeyAt: nextKeyAt(ks),
    pending,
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
  const ks = await readKeys(store, playerId, t);
  if (ks.keys < 1) return fail(409, "no_keys", { nextKeyAt: nextKeyAt(ks) });
  const day = raidDay(t);
  const b = await ensureBoss(store, member, day, ti);
  // личный урон засчитывается полностью, даже если Кронос уже повержен; здоровье Пантеона — до нуля
  const dealt = capped.damage;
  const toPool = Math.min(dealt, Math.max(0, b.hp));
  const prev = await store.getHit(member.pantheonId, day, ti, playerId);
  const hero = String(name || member.playerName || "Герой").trim().slice(0, 20) || "Герой";
  await store.upsertHit({
    pantheonId: member.pantheonId, week: day, tier: ti, playerId, name: hero,
    damage: (prev ? prev.damage : 0) + dealt, hits: (prev ? prev.hits : 0) + 1,
    chests: prev ? prev.chests : 0, killClaimed: prev ? prev.killClaimed : false,
  });
  b.hp -= toPool;
  let killed = false;
  if (b.hp <= 0 && !b.killedAt) {
    b.hp = 0;
    b.killedAt = t.toISOString();
    killed = true;
    if (ti + 1 < RAID.tiers.length && ti + 1 > maxTier) await store.setProgress(member.pantheonId, ti + 1);
  }
  await store.saveBoss(member.pantheonId, day, ti, b);
  // ключ: если был полный запас, восстановление начинается с этого боя
  await store.saveKeys(playerId, { keys: ks.keys - 1, ts: ks.keys >= RAID.maxKeys ? t.getTime() : ks.ts });
  store.lastHitAt.set(playerId, t.getTime());
  return { ok: true, damage: dealt, capped: capped.capped, killed, tierName: RAID.tiers[ti].name, view: await getRaid(store, { playerId, member, now: t }) };
}

// забрать все награды прошлых дней (после сброса)
export async function claimRewards(store, { playerId, member, level, now }) {
  const t = now || new Date();
  if (!playerId) return fail(400, "need_player");
  const rows = store.pending ? await store.pending(playerId, raidDay(t), fromDayOf(t)) : [];
  if (!rows.length) return fail(409, "nothing_to_claim");
  const total = { gold: 0, etherit: 0, gear: [], gems: [], herbs: 0, seal: 0, frame: null, chests: 0, days: [] };
  for (const h of rows) {
    const b = await store.getBoss(h.pantheonId, h.week, h.tier);
    const killed = !!(b && b.killedAt);
    const r = dayReward(h.tier, h.damage, h.chests, killed, level);
    total.gold += r.gold; total.etherit += r.etherit; total.herbs += r.herbs; total.seal += r.seal;
    total.gear.push(...r.gear); total.gems.push(...r.gems); total.chests += r.chests;
    if (r.frame) total.frame = r.frame;
    total.days.push({ day: h.week, tier: h.tier, tierName: RAID.tiers[h.tier].name, chests: r.chests, killed });
    await store.upsertHit({ ...h, chests: 7, killClaimed: true });
  }
  return { ok: true, reward: total, view: await getRaid(store, { playerId, member, now: t }) };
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
    const playerId = (await resolveHero(ctx, req, q)).id;
    return reply(await getRaid(store, { playerId, member: await resolve(playerId), now }));
  }
  if (method === "POST" && (route === "/api/raid/hit" || route === "/api/raid/claim")) {
    if (allowWrite && !allowWrite(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = (await readBody(req)) || {};
    // уровень и имя берём из сохранения героя, а не из запроса: от уровня зависят урон и награды
    const who = await resolveHero(ctx, req, body.playerId);
    const playerId = who.id;
    const level = sql ? who.level : body.level;
    const name = sql ? who.name : body.name;
    const member = await resolve(playerId);
    if (route === "/api/raid/hit") {
      const r = await withLock("raid:" + (member ? member.pantheonId : 0), () => recordHit(store, { playerId, member, tier: body.tier, damage: body.damage, level, name, now }));
      if (r.ok && r.killed && ctx.onEvent && Number(body.tier) >= 1) {
        try { await ctx.onEvent({ kind: "raid_kill", playerId, name: member.pantheonName, detail: r.tierName }); } catch { /* ignore */ }
      }
      return reply(r);
    }
    const r = await withLock("raidclaim:" + playerId, () => claimRewards(store, { playerId, member, level, now }));
    if (r.ok) await etherMove(sql, playerId, "raid:" + now.getTime(), "raid", r.reward.etherit);
    return reply(r);
  }
  return send(req, res, 404, { error: "Not found" });
}
