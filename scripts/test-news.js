import assert from "node:assert/strict";
import { createMemoryStore, postNews, pushNews, getNews } from "../src/news.js";
import { createMemoryStore as arenaMem, enterArena, startFight, finishFight } from "../src/arena.js";

const ok = (n) => console.log("ok  ", n);
const P = "11111111-1111-4111-8111-111111111111";
const store = createMemoryStore({ players: [{ id: P, name: "Ария" }] });
let r = await postNews(store, { playerId: P, kind: "mythic_craft", detail: "Клинок Бездны" });
assert.ok(r.ok); ok("client news");
r = await postNews(store, { playerId: P, kind: "mythic_craft", detail: "x" });
assert.equal(r.status, 429); ok("rate limit");
r = await postNews(store, { playerId: P, kind: "boss_kill", now: new Date(Date.now() + 60000) });
assert.equal(r.error, "bad_kind"); ok("server-only kinds refused");
await pushNews(store, { name: "Бран", kind: "boss_kill" });
const list = await getNews(store);
assert.equal(list.news.length, 2);
assert.match(list.news[0].text, /Бран.*Тиран/);
assert.match(list.news[1].text, /Ария выковал мифический предмет: «Клинок Бездны»/); ok("list newest first");

const a = arenaMem({ players: [{ id: P, name: "Ария", classId: "guardian", level: 5 }] });
const t0 = new Date("2026-12-07T10:00:00Z");
await enterArena(a, { playerId: P, now: t0, snapshot: { power: 30, accuracy: 20, will: 15, vitality: 30, speed: 15, crit: 0.1, maxHealth: 300, maxEnergy: 150, abilities: [] } });
for (let i = 2; i <= 4; i += 1) await a.upsertFighter({ playerId: "o" + i, name: "O" + i, level: 5, rating: 1005, snapshot: {} });
const f = await startFight(a, { playerId: P, opponentId: "npc-1", now: t0 });
const fin = await finishFight(a, { playerId: P, fightId: f.fightId, won: true, now: new Date(t0.getTime() + 5000) });
assert.ok(fin.ok);
assert.equal(fin.enteredTop, 1); ok("arena top entry detected");

// ранги арены: награда за победу растёт с рангом
import { arenaRank, ARENA, ARENA_RANKS } from "../src/arena.js";
assert.equal(arenaRank(1000).id, "recruit");
assert.equal(arenaRank(1250).id, "silver");
assert.equal(arenaRank(1999).id, "legend");
const Q = "22222222-2222-4222-8222-222222222222";
const a2 = arenaMem({ players: [{ id: Q, name: "Бран", classId: "guardian", level: 10 }] });
await enterArena(a2, { playerId: Q, now: t0, snapshot: { power: 30, accuracy: 20, will: 15, vitality: 30, speed: 15, crit: 0.1, maxHealth: 300, maxEnergy: 150, abilities: [] } });
await a2.upsertFighter({ ...(await a2.getFighter(Q)), rating: 1260 });
const f2 = await startFight(a2, { playerId: Q, opponentId: "npc-1", now: t0 });
const fin2 = await finishFight(a2, { playerId: Q, fightId: f2.fightId, won: true, now: new Date(t0.getTime() + 5000) });
const base = ARENA.rewardWin(10);
assert.equal(fin2.rewards.gold, Math.round(base.gold * 1.3));
assert.equal(fin2.rewards.etherit, 2);
ok("arena rank rewards");
assert.equal(ARENA_RANKS.length, 6);
