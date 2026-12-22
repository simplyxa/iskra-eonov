// Арена: бой с копией героя другого игрока. Копия дерётся под управлением ИИ.
// Сервер хранит снимки, выдаёт соперников, считает рейтинг, лимит боёв и награды.
import { etherMove } from "./ether.js";
import { resolveHero } from "./identity.js";
import { withLock } from "./lock.js";
import { jerusalemDay } from "./world-boss.js";
import { createHash, randomUUID } from "node:crypto";

export const ARENA = {
  fightsPerDay: 5,
  startRating: 1000,
  kFactor: 24,
  minFightMs: 1500,
  staleMs: 15 * 60 * 1000,
  maxPerOpponentPerDay: 2,
  opponents: 5,
  leaderboard: 10,
  rewardWin: (level) => ({ gold: 120 + level * 6, etherit: 1 }),
  rewardLoss: (level) => ({ gold: 25 + level * 2, etherit: 0 }),
};

// Ранги арены по рейтингу. Чем выше ранг, тем больше награда за победу.
export const ARENA_RANKS = [
  { id: "recruit", name: "Новобранец", min: 0, goldMul: 1, etherit: 1 },
  { id: "bronze", name: "Бронза", min: 1100, goldMul: 1.15, etherit: 1 },
  { id: "silver", name: "Серебро", min: 1250, goldMul: 1.3, etherit: 2 },
  { id: "gold", name: "Золото", min: 1400, goldMul: 1.5, etherit: 2 },
  { id: "ether", name: "Эфир", min: 1600, goldMul: 1.75, etherit: 3 },
  { id: "legend", name: "Легенда", min: 1800, goldMul: 2, etherit: 3 },
];

export function arenaRank(rating) {
  const r = Number(rating) || 0;
  let out = ARENA_RANKS[0];
  for (const t of ARENA_RANKS) if (r >= t.min) out = t;
  return out;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(Number(v)) ? Number(v) : lo));
const EFFECT_KEYS = ["weaken", "slow", "blind", "dot", "shield", "mark", "markDamage", "stun", "evade", "heal", "critBonus", "energy", "bleed", "resist", "nextDamageBonus", "hits"];

// Ограничения по уровню: клиент присылает свои боевые показатели, но выше разумного сервер их не принимает.
// Таланты копии: только боевые модификаторы, у каждого свой потолок.
// Здоровье, энергия и крит уже учтены в статах снимка, поэтому их здесь нет.
const MOD_CAPS = {
  damagePct: 0.6, hastePct: 0.5, critDmgPct: 0.8, predatoryPct: 0.3, startShield: 400, dodge: 0.35,
  dmgTakenPct: 0.4, secondWindPct: 0.5, energyRegenPct: 1.2, healPct: 1, statusDurPct: 0.8, siphon: 0.3,
  armorPenPct: 0.3, hitPct: 0.15, critBleed: 0.6, lifestealPct: 0.15, executePct: 0.5, thornsPct: 0.3,
  regenPct: 0.02, lastStandPct: 0.25, shieldPct: 0.8, cheatDeath: 0.3, dotDmgPct: 1, dotLeechPct: 0.6,
  resonance: 10, critEnergy: 20, shieldHpPct: 0.2, healShieldPct: 0.5, echoPct: 0.3, openerCrit: 0.8,
};
export function sanitizeMods(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, cap] of Object.entries(MOD_CAPS)) {
    const v = Number(raw[k]);
    if (Number.isFinite(v) && v > 0) out[k] = Math.round(Math.min(cap, v) * 10000) / 10000;
  }
  return out;
}

export function sanitizeSnapshot(raw, level) {
  if (!raw || typeof raw !== "object") return null;
  const L = clamp(level, 1, 200);
  const snap = {
    power: Math.round(clamp(raw.power, 1, 40 + L * 12)),
    accuracy: Math.round(clamp(raw.accuracy, 1, 30 + L * 6)),
    will: Math.round(clamp(raw.will, 1, 30 + L * 6)),
    vitality: Math.round(clamp(raw.vitality, 1, 40 + L * 10)),
    speed: Math.round(clamp(raw.speed, 1, 30 + L * 6)),
    crit: Math.round(clamp(raw.crit, 0, 0.8) * 1000) / 1000,
    gender: raw.gender === "female" ? "female" : "male",
    maxHealth: Math.round(clamp(raw.maxHealth, 30, 200 + L * 80)),
    maxEnergy: Math.round(clamp(raw.maxEnergy, 20, 150 + L * 30)),
    abilities: [],
    mods: sanitizeMods(raw.mods),
  };
  for (const a of (Array.isArray(raw.abilities) ? raw.abilities : []).slice(0, 6)) {
    if (!a || typeof a !== "object") continue;
    const ab = {
      id: String(a.id || "").replace(/[^\w-]/g, "").slice(0, 40) || "skill",
      name: String(a.name || "Умение").replace(/[\u0000-\u001f<>]/g, " ").slice(0, 40),
      damageMultiplier: Math.round(clamp(a.damageMultiplier, 0, 4) * 100) / 100,
      energyCost: Math.round(clamp(a.energyCost, 0, 100)),
      cooldown: Math.round(clamp(a.cooldown, 1, 60) * 10) / 10,
    };
    if (a.hits != null) ab.hits = Math.round(clamp(a.hits, 1, 5));
    if (a.cls === true) ab.cls = true;
    if (a.effect && typeof a.effect === "object") {
      const eff = {};
      for (const k of EFFECT_KEYS) if (a.effect[k] != null && Number.isFinite(Number(a.effect[k]))) eff[k] = clamp(a.effect[k], 0, k === "shield" || k === "heal" || k === "markDamage" ? 400 : 60);
      if (Object.keys(eff).length) ab.effect = eff;
    }
    snap.abilities.push(ab);
  }
  if (!snap.abilities.length) snap.abilities.push({ id: "arena_strike", name: "Удар", damageMultiplier: 1.4, energyCost: 15, cooldown: 8 });
  return snap;
}

// Гладиаторы-NPC: арена не пустует. Показатели растут вместе с уровнем игрока.
const NPC_NAMES = ["Каэль Железный", "Мира Острый Взгляд", "Брон Каменная Рука", "Лисса Теневой Шаг", "Торн Угольная Печать", "Иррис Звонкая Сталь", "Волт Пепельный", "Нэя Лунный Клинок"];
export function npcFighter(index, forLevel) {
  const i = ((index % NPC_NAMES.length) + NPC_NAMES.length) % NPC_NAMES.length;
  const L = clamp(forLevel, 1, 200) + ((i % 3) - 1);
  const level = Math.max(1, Math.round(L));
  const f = 0.85 + (i % 4) * 0.1;
  const snap = {
    power: Math.round((12 + 2 * (level - 1)) * f),
    accuracy: Math.round((10 + (level - 1)) * f),
    will: Math.round((8 + (level - 1)) * f),
    vitality: Math.round((16 + 2 * (level - 1)) * f),
    speed: Math.round((7 + (level - 1)) * f),
    crit: 0.05,
    gender: i % 2 ? "female" : "male",
    maxHealth: Math.round((140 + 12 * (level - 1)) * f),
    maxEnergy: Math.round((80 + 8 * (level - 1)) * f),
    abilities: [
      { id: "npc_strike", name: "Тяжёлый удар", damageMultiplier: 1.6, energyCost: 20, cooldown: 10 },
      { id: "npc_guard", name: "Стойка", damageMultiplier: 1.0, energyCost: 16, cooldown: 12, effect: { shield: 30 + level * 4 } },
    ],
  };
  return { playerId: "npc-" + i, name: NPC_NAMES[i], classId: "npc", level, rating: 850 + i * 60, wins: 0, losses: 0, snapshot: snap, npc: true };
}
const isNpcId = (id) => /^npc-\d+$/.test(String(id || ""));

export function eloDelta(myRating, oppRating, won, k = ARENA.kFactor) {
  const expected = 1 / (1 + Math.pow(10, (oppRating - myRating) / 400));
  return Math.round(k * ((won ? 1 : 0) - expected));
}

// ---------- хранилища ----------
export function createMemoryStore(seed) {
  const d = { fighters: new Map(), fights: new Map(), used: new Map(), vs: new Map(), players: new Map() };
  if (seed && seed.players) for (const p of seed.players) d.players.set(p.id, { ...p });
  const view = (f) => (f ? { ...f } : null);
  return {
    kind: "memory",
    async playerInfo(id) { const p = d.players.get(id); return p ? { ...p } : null; },
    async upsertFighter(f) {
      const cur = d.fighters.get(f.playerId);
      d.fighters.set(f.playerId, { rating: ARENA.startRating, wins: 0, losses: 0, ...(cur || {}), ...f });
    },
    async getFighter(id) { return view(d.fighters.get(id)); },
    async near(rating, excludeId, limit) {
      return [...d.fighters.values()].filter((f) => f.playerId !== excludeId && f.snapshot).sort((a, b) => Math.abs(a.rating - rating) - Math.abs(b.rating - rating)).slice(0, limit).map(view);
    },
    async top(limit) { return [...d.fighters.values()].sort((a, b) => b.rating - a.rating || b.wins - a.wins).slice(0, limit).map(view); },
    async rankOf(rating) { return 1 + [...d.fighters.values()].filter((f) => f.rating > rating).length; },
    async setResult(id, rating, won) { const f = d.fighters.get(id); if (!f) return; f.rating = rating; if (won) f.wins += 1; else f.losses += 1; },
    async used(id, day) { return d.used.get(id + ":" + day) || 0; },
    async bumpUsed(id, day) { const k = id + ":" + day; d.used.set(k, (d.used.get(k) || 0) + 1); },
    async vsCount(id, oppId, day) { return d.vs.get(id + ":" + oppId + ":" + day) || 0; },
    async bumpVs(id, oppId, day) { const k = id + ":" + oppId + ":" + day; d.vs.set(k, (d.vs.get(k) || 0) + 1); },
    async createFight(f) { d.fights.set(f.id, { ...f, done: false }); },
    async getFight(id) { return view(d.fights.get(id)); },
    async closeFight(id) { const f = d.fights.get(id); if (f) f.done = true; },
    async pendingFights(playerId) { return [...d.fights.values()].filter((f) => f.playerId === playerId && !f.done).map(view); },
  };
}

export async function initArenaTables(sql) {
  await sql`CREATE TABLE IF NOT EXISTS arena_fighters (
    player_id UUID PRIMARY KEY, name TEXT NOT NULL, class_id TEXT NOT NULL DEFAULT '', level INT NOT NULL DEFAULT 1,
    rating INT NOT NULL DEFAULT 1000, wins INT NOT NULL DEFAULT 0, losses INT NOT NULL DEFAULT 0,
    snapshot JSONB, updated_at TIMESTAMPTZ DEFAULT NOW())`;
  await sql`CREATE INDEX IF NOT EXISTS arena_fighters_rating_idx ON arena_fighters (rating DESC)`;
  await sql`CREATE TABLE IF NOT EXISTS arena_daily (player_id UUID NOT NULL, day TEXT NOT NULL, n INT NOT NULL DEFAULT 0, PRIMARY KEY (player_id, day))`;
  await sql`CREATE TABLE IF NOT EXISTS arena_vs (player_id UUID NOT NULL, opponent TEXT NOT NULL, day TEXT NOT NULL, n INT NOT NULL DEFAULT 0, PRIMARY KEY (player_id, opponent, day))`;
  await sql`CREATE TABLE IF NOT EXISTS arena_fights (
    id UUID PRIMARY KEY, player_id UUID NOT NULL, opponent TEXT NOT NULL, my_rating INT NOT NULL, opp_rating INT NOT NULL,
    started_at BIGINT NOT NULL, done BOOLEAN NOT NULL DEFAULT FALSE)`;
  await sql`CREATE INDEX IF NOT EXISTS arena_fights_player_idx ON arena_fights (player_id, done)`;
}

const fRow = (x) => (x ? { playerId: x.player_id, name: x.name, classId: x.class_id, level: x.level, rating: x.rating, wins: x.wins, losses: x.losses, snapshot: x.snapshot || null } : null);
const fightRow = (x) => (x ? { id: x.id, playerId: x.player_id, opponent: x.opponent, myRating: x.my_rating, oppRating: x.opp_rating, startedAt: Number(x.started_at), done: !!x.done } : null);

export function createSqlStore(sql) {
  return {
    kind: "sql",
    async playerInfo(id) {
      const r = await sql`SELECT id, name, class_id, (data->'player'->>'level') AS level FROM players WHERE id = ${id}`;
      return r[0] ? { id: r[0].id, name: r[0].name, classId: r[0].class_id, level: clamp(parseInt(r[0].level, 10) || 1, 1, 200) } : null;
    },
    async upsertFighter(f) {
      await sql`INSERT INTO arena_fighters (player_id, name, class_id, level, snapshot, updated_at)
        VALUES (${f.playerId}, ${f.name}, ${f.classId}, ${f.level}, ${JSON.stringify(f.snapshot)}::jsonb, NOW())
        ON CONFLICT (player_id) DO UPDATE SET name = EXCLUDED.name, class_id = EXCLUDED.class_id, level = EXCLUDED.level, snapshot = EXCLUDED.snapshot, updated_at = NOW()`;
    },
    async getFighter(id) { const r = await sql`SELECT * FROM arena_fighters WHERE player_id = ${id}`; return fRow(r[0]); },
    async near(rating, excludeId, limit) {
      const r = await sql`SELECT * FROM arena_fighters WHERE player_id <> ${excludeId} AND snapshot IS NOT NULL ORDER BY ABS(rating - ${rating}), updated_at DESC LIMIT ${limit}`;
      return r.map(fRow);
    },
    async top(limit) { const r = await sql`SELECT * FROM arena_fighters ORDER BY rating DESC, wins DESC LIMIT ${limit}`; return r.map(fRow); },
    async rankOf(rating) { const r = await sql`SELECT COUNT(*)::int AS n FROM arena_fighters WHERE rating > ${rating}`; return 1 + (r[0]?.n || 0); },
    async setResult(id, rating, won) {
      if (won) await sql`UPDATE arena_fighters SET rating = ${rating}, wins = wins + 1 WHERE player_id = ${id}`;
      else await sql`UPDATE arena_fighters SET rating = ${rating}, losses = losses + 1 WHERE player_id = ${id}`;
    },
    async used(id, day) { const r = await sql`SELECT n FROM arena_daily WHERE player_id = ${id} AND day = ${day}`; return r[0]?.n || 0; },
    async bumpUsed(id, day) { await sql`INSERT INTO arena_daily (player_id, day, n) VALUES (${id}, ${day}, 1) ON CONFLICT (player_id, day) DO UPDATE SET n = arena_daily.n + 1`; },
    async vsCount(id, oppId, day) { const r = await sql`SELECT n FROM arena_vs WHERE player_id = ${id} AND opponent = ${oppId} AND day = ${day}`; return r[0]?.n || 0; },
    async bumpVs(id, oppId, day) { await sql`INSERT INTO arena_vs (player_id, opponent, day, n) VALUES (${id}, ${oppId}, ${day}, 1) ON CONFLICT (player_id, opponent, day) DO UPDATE SET n = arena_vs.n + 1`; },
    async createFight(f) { await sql`INSERT INTO arena_fights (id, player_id, opponent, my_rating, opp_rating, started_at) VALUES (${f.id}, ${f.playerId}, ${f.opponent}, ${f.myRating}, ${f.oppRating}, ${f.startedAt})`; },
    async getFight(id) { const r = await sql`SELECT * FROM arena_fights WHERE id = ${id}`; return fightRow(r[0]); },
    async closeFight(id) { await sql`UPDATE arena_fights SET done = TRUE WHERE id = ${id}`; },
    async pendingFights(playerId) { const r = await sql`SELECT * FROM arena_fights WHERE player_id = ${playerId} AND done = FALSE`; return r.map(fightRow); },
  };
}

// ---------- логика ----------
const fail = (status, error, extra) => ({ ok: false, status, error, ...(extra || {}) });
// Номер героя наружу не отдаём: соперника игра знает по короткому коду.
const codes = new Map();
export function opponentCode(playerId) {
  if (isNpcId(playerId)) return playerId;
  const code = "f" + createHash("sha256").update("arena:" + playerId).digest("hex").slice(0, 20);
  if (codes.size > 20000) codes.clear();
  codes.set(code, playerId);
  return code;
}
const pub = (f) => ({ id: opponentCode(f.playerId), name: f.name, classId: f.classId, level: f.level, rating: f.rating, wins: f.wins || 0, losses: f.losses || 0, npc: !!f.npc });

// Брошенные бои (закрыли игру) засчитываем поражением, иначе из проигрыша можно просто выйти.
async function settleStale(store, playerId, now) {
  for (const f of await store.pendingFights(playerId)) {
    if (now.getTime() - f.startedAt > ARENA.staleMs) await resolveFight(store, f, false, now);
  }
}

async function resolveFight(store, fight, won, now) {
  await store.closeFight(fight.id);
  const me = await store.getFighter(fight.playerId);
  const delta = eloDelta(fight.myRating, fight.oppRating, won);
  const rating = Math.max(0, (me ? me.rating : fight.myRating) + delta);
  await store.setResult(fight.playerId, rating, won);
  return { delta, rating };
}

export async function enterArena(store, { playerId, snapshot, now }) {
  const n = now || new Date();
  if (!playerId) return fail(400, "need_player");
  const info = await store.playerInfo(playerId);
  if (!info) return fail(404, "unknown_player");
  if (snapshot) {
    const snap = sanitizeSnapshot(snapshot, info.level);
    if (!snap) return fail(400, "bad_snapshot");
    await store.upsertFighter({ playerId, name: info.name, classId: info.classId, level: info.level, snapshot: snap });
  }
  const me = await store.getFighter(playerId);
  if (!me) return fail(409, "no_snapshot");
  await settleStale(store, playerId, n);
  return getArena(store, { playerId, now: n });
}

export async function getArena(store, { playerId, now }) {
  const n = now || new Date();
  const day = jerusalemDay(n);
  const me = playerId ? await store.getFighter(playerId) : null;
  const used = playerId ? await store.used(playerId, day) : 0;
  const out = { ok: true, config: { fightsPerDay: ARENA.fightsPerDay }, top: (await store.top(ARENA.leaderboard)).map(pub) };
  if (me) {
    const level = me.level;
    const real = (await store.near(me.rating, playerId, ARENA.opponents * 3)).slice(0, ARENA.opponents * 2);
    // из ближайших по рейтингу берём случайных, чтобы список не был одним и тем же
    const pool = real.sort(() => Math.random() - 0.5).slice(0, ARENA.opponents);
    let k = Math.floor(Math.random() * 8);
    while (pool.length < ARENA.opponents) { pool.push(npcFighter(k, level)); k += 1; }
    const seen = new Set();
    const list = pool.filter((f) => !seen.has(f.playerId) && seen.add(f.playerId));
    out.me = { ...pub(me), rank: await store.rankOf(me.rating), attemptsLeft: Math.max(0, ARENA.fightsPerDay - used) };
    out.opponents = list.map(pub);
  }
  return out;
}

export async function startFight(store, { playerId, opponentId, now }) {
  const n = now || new Date();
  if (!playerId) return fail(400, "need_player");
  const me = await store.getFighter(playerId);
  if (!me) return fail(409, "no_snapshot");
  const day = jerusalemDay(n);
  await settleStale(store, playerId, n);
  for (const f of await store.pendingFights(playerId)) await resolveFight(store, f, false, n);
  if ((await store.used(playerId, day)) >= ARENA.fightsPerDay) return fail(429, "no_attempts");
  let opp;
  if (isNpcId(opponentId)) opp = npcFighter(Number(String(opponentId).slice(4)), me.level);
  else {
    if (opponentId === playerId) return fail(400, "self");
    const oppId = codes.get(opponentId) || opponentId;
    if (oppId === playerId) return fail(400, "self");
    opp = await store.getFighter(oppId);
  }
  if (!opp || !opp.snapshot) return fail(404, "no_opponent");
  if ((await store.vsCount(playerId, opp.playerId, day)) >= ARENA.maxPerOpponentPerDay) return fail(429, "same_opponent", { limit: ARENA.maxPerOpponentPerDay });
  await store.bumpUsed(playerId, day);
  await store.bumpVs(playerId, opp.playerId, day);
  const fight = { id: randomUUID(), playerId, opponent: opp.playerId, myRating: me.rating, oppRating: opp.rating, startedAt: n.getTime() };
  await store.createFight(fight);
  return { ok: true, fightId: fight.id, opponent: { ...pub(opp), snapshot: opp.snapshot }, attemptsLeft: Math.max(0, ARENA.fightsPerDay - (await store.used(playerId, day))) };
}

export async function finishFight(store, { playerId, fightId, won, now }) {
  const n = now || new Date();
  const fight = fightId ? await store.getFight(String(fightId)) : null;
  if (!fight || fight.playerId !== playerId) return fail(404, "no_fight");
  if (fight.done) return fail(409, "already_done");
  const me = await store.getFighter(playerId);
  const level = me ? me.level : 1;
  const tooFast = !!won && n.getTime() - fight.startedAt < ARENA.minFightMs;
  if (tooFast) {
    // подозрительно быстрый «выигрыш»: бой аннулируется без рейтинга и наград, попытка тратится
    await store.closeFight(fight.id);
    const view = await getArena(store, { playerId, now: n });
    return { ok: true, won: false, tooFast: true, delta: 0, rating: view.me ? view.me.rating : fight.myRating, rewards: { gold: 0, etherit: 0 }, view };
  }
  const win = !!won;
  const topBefore = win ? (await store.top(3)).map((f) => f.playerId) : [];
  const res = await resolveFight(store, fight, win, n);
  let enteredTop = 0;
  if (win && !topBefore.includes(playerId)) {
    const idx = (await store.top(3)).findIndex((f) => f.playerId === playerId);
    if (idx >= 0) enteredTop = idx + 1;
  }
  // награда за победу зависит от ранга до боя
  const tierBefore = arenaRank(fight.myRating);
  const tierAfter = arenaRank(res.rating);
  const base = win ? ARENA.rewardWin(level) : ARENA.rewardLoss(level);
  const rewards = win ? { gold: Math.round(base.gold * tierBefore.goldMul), etherit: tierBefore.etherit } : base;
  const rankUp = win && ARENA_RANKS.indexOf(tierAfter) > ARENA_RANKS.indexOf(tierBefore) ? tierAfter.name : "";
  const view = await getArena(store, { playerId, now: n });
  return { ok: true, won: win, tooFast: false, delta: res.delta, rating: res.rating, rewards, view, enteredTop, rankUp, name: me ? me.name : "" };
}

// ---------- HTTP ----------
export async function handleArena(req, res, ctx) {
  const { method, reqPath, url, sql, send, readBody, bearerToken, isUuid, getSessionUser, playerIdForUser, clientIp, allowWrite } = ctx;
  const store = ctx.store || (sql ? createSqlStore(sql) : createMemoryStore());
  const route = reqPath.replace(/\/+$/, "");
  const resolveId = async (candidate) => (await resolveHero(ctx, req, candidate)).id;
  const reply = (r) => send(req, res, r.ok ? 200 : (r.status || 400), r);
  if (route === "/api/arena" && method === "GET") {
    return reply(await getArena(store, { playerId: await resolveId(url.searchParams.get("playerId")) }));
  }
  if (method !== "POST") return send(req, res, 404, { error: "Not found" });
  if (allowWrite && !allowWrite(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
  const body = (await readBody(req)) || {};
  const playerId = await resolveId(body.playerId);
  if (route === "/api/arena/enter") return reply(await withLock("arena:" + playerId, () => enterArena(store, { playerId, snapshot: body.snapshot })));
  if (route === "/api/arena/start") return reply(await withLock("arena:" + playerId, () => startFight(store, { playerId, opponentId: String(body.opponentId || "") })));
  if (route === "/api/arena/finish") {
    const r = await withLock("arena:" + playerId, () => finishFight(store, { playerId, fightId: body.fightId, won: body.won === true }));
    if (r.ok && r.rewards) await etherMove(sql, playerId, "arena:" + body.fightId, "arena", r.rewards.etherit);
    if (r.ok && r.enteredTop && ctx.onEvent) {
      try { await ctx.onEvent({ kind: "arena_top", playerId, name: r.name, detail: r.enteredTop + "-е" }); } catch { /* лента не должна ломать бой */ }
    }
    if (r.ok && r.rankUp && ARENA_RANKS.findIndex((t) => t.name === r.rankUp) >= 3 && ctx.onEvent) {
      try { await ctx.onEvent({ kind: "arena_rank", playerId, name: r.name, detail: r.rankUp }); } catch { /* ignore */ }
    }
    return reply(r);
  }
  return send(req, res, 404, { error: "Not found" });
}
