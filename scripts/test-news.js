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
