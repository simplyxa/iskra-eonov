import { createMemoryStore, enterArena, getArena, startFight, finishFight, sanitizeSnapshot, eloDelta, npcFighter, ARENA } from "../src/arena.js";
let failed = 0;
const ok = (c, n) => { if (c) console.log("ok  ", n); else { console.log("FAIL", n); failed += 1; } };
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const snap = { power: 30, accuracy: 20, will: 15, vitality: 30, speed: 15, crit: 0.1, maxHealth: 300, maxEnergy: 150, abilities: [{ id: "a", name: "Удар", damageMultiplier: 1.5, energyCost: 20, cooldown: 8, effect: { weaken: 2 } }] };
const store = createMemoryStore({ players: [
  { id: id(1), name: "Один", classId: "guardian", level: 13 },
  { id: id(2), name: "Два", classId: "rift_mage", level: 10 },
  { id: id(3), name: "Читер", classId: "guardian", level: 3 },
] });
const t0 = new Date("2026-12-07T10:00:00Z");
const later = (s, base = t0) => new Date(base.getTime() + s * 1000);

// снимок
const s = sanitizeSnapshot({ ...snap, power: 99999, abilities: [{ id: "x<", name: "<b>", damageMultiplier: 50, energyCost: -5, cooldown: 0, effect: { shield: 9999, evil: 5 } }] }, 3);
ok(s.power === 40 + 3 * 12 && s.abilities[0].damageMultiplier === 4 && s.abilities[0].energyCost === 0 && s.abilities[0].cooldown === 1, "snapshot clamped by level");
ok(s.abilities[0].effect.shield === 400 && s.abilities[0].effect.evil === undefined && !s.abilities[0].name.includes("<"), "snapshot effects whitelisted");
ok(sanitizeSnapshot(null, 5) === null, "bad snapshot rejected");
{
  const m = sanitizeSnapshot({ ...snap, mods: { dodge: 5, damagePct: 0.2, hpPct: 0.5, evil: 3, thornsPct: -1 }, abilities: [{ id: "a", name: "A", damageMultiplier: 1, energyCost: 10, cooldown: 7.5, cls: true }] }, 5);
  ok(m.mods.dodge === 0.35 && m.mods.damagePct === 0.2, "mods clamped");
  ok(m.mods.hpPct === undefined && m.mods.evil === undefined && m.mods.thornsPct === undefined, "unknown/negative mods dropped");
  ok(m.abilities[0].cls === true && m.abilities[0].cooldown === 7.5, "ability cls flag and fractional cooldown kept");
}
ok(eloDelta(1000, 1000, true) === 12 && eloDelta(1000, 1000, false) === -12 && eloDelta(1200, 1000, true) < 12, "elo");

let r = await enterArena(store, { playerId: id(1), snapshot: snap, now: t0 });
ok(r.ok && r.me.rating === ARENA.startRating && r.me.attemptsLeft === 5, "enter arena");
ok(r.opponents.length === ARENA.opponents && r.opponents.every((o) => o.npc), "npc opponents fill empty arena");
r = await enterArena(store, { playerId: id(99), snapshot: snap, now: t0 });
ok(!r.ok && r.error === "unknown_player", "unknown player");
r = await enterArena(store, { playerId: id(2), snapshot: snap, now: t0 });
r = await enterArena(store, { playerId: id(1), now: t0 });
ok(r.opponents.some((o) => o.id === id(2)) || r.opponents.length === 5, "real fighter can appear");

// бой с NPC
let st = await startFight(store, { playerId: id(1), opponentId: "npc-1", now: t0 });
ok(st.ok && st.fightId && st.opponent.snapshot && st.attemptsLeft === 4, "start fight vs npc");
let fin = await finishFight(store, { playerId: id(1), fightId: st.fightId, won: true, now: later(1, t0) });
ok(fin.ok && fin.tooFast && !fin.won && fin.delta === 0 && !fin.rewards.gold, "instant win is not counted");
st = await startFight(store, { playerId: id(1), opponentId: "npc-1", now: later(10, t0) });
fin = await finishFight(store, { playerId: id(1), fightId: st.fightId, won: true, now: later(40, t0) });
ok(fin.ok && fin.won && fin.delta > 0 && fin.rewards.gold > 0 && fin.rewards.etherit === 1, "win gives rating and rewards");
const ratingAfterWin = fin.rating;
fin = await finishFight(store, { playerId: id(1), fightId: st.fightId, won: true, now: later(50, t0) });
ok(!fin.ok && fin.error === "already_done", "fight cannot be finished twice");
fin = await finishFight(store, { playerId: id(2), fightId: st.fightId, won: true, now: later(50, t0) });
ok(!fin.ok && fin.error === "no_fight", "foreign fight rejected");

// лимит на одного соперника
st = await startFight(store, { playerId: id(1), opponentId: "npc-1", now: later(60, t0) });
ok(!st.ok && st.error === "same_opponent", "same opponent limit");

// проигрыш
st = await startFight(store, { playerId: id(1), opponentId: "npc-2", now: later(70, t0) });
fin = await finishFight(store, { playerId: id(1), fightId: st.fightId, won: false, now: later(100, t0) });
ok(fin.ok && !fin.won && fin.delta < 0 && fin.rewards.etherit === 0 && fin.rewards.gold > 0, "loss gives small gold and no etherit");

// лимит в день
for (let k = 3; k <= 8; k++) {
  const x = await startFight(store, { playerId: id(1), opponentId: "npc-" + k, now: later(200 + k, t0) });
  if (x.ok) await finishFight(store, { playerId: id(1), fightId: x.fightId, won: false, now: later(260 + k, t0) });
}
st = await startFight(store, { playerId: id(1), opponentId: "npc-7", now: later(500, t0) });
ok(!st.ok && st.error === "no_attempts", "5 fights per day");
const nextDay = new Date("2026-12-08T10:00:00Z");
st = await startFight(store, { playerId: id(1), opponentId: "npc-7", now: nextDay });
ok(st.ok, "attempts reset next day");

// брошенный бой = поражение
const store2 = createMemoryStore({ players: [{ id: id(5), name: "Беглец", classId: "guardian", level: 5 }] });
await enterArena(store2, { playerId: id(5), snapshot: snap, now: t0 });
const a = await startFight(store2, { playerId: id(5), opponentId: "npc-0", now: t0 });
const v = await enterArena(store2, { playerId: id(5), now: later(ARENA.staleMs / 1000 + 5, t0) });
ok(v.me.rating < ARENA.startRating && v.me.losses === 1, "abandoned fight counts as loss");
const late = await finishFight(store2, { playerId: id(5), fightId: a.fightId, won: true, now: later(ARENA.staleMs / 1000 + 6, t0) });
ok(!late.ok && late.error === "already_done", "abandoned fight cannot be won later");

// таблица лидеров
const g = await getArena(store, { playerId: id(1), now: t0 });
ok(g.top.length >= 2 && g.top[0].rating >= g.top[1].rating, "leaderboard sorted");
ok(npcFighter(3, 10).snapshot.power > 0, "npc stats");
if (failed) process.exit(1);
