import assert from "node:assert/strict";
import { createMemoryStore, getRaid, recordHit, claimRewards, raidDay, RAID, chestNeed, keysState, dayReward } from "../src/raid.js";
const ok = (n) => console.log("ok  ", n);
const P = "33333333-3333-4333-8333-333333333333";
const Q = "44444444-4444-4444-8444-444444444444";
const mem = { pantheonId: 7, pantheonName: "Искра", count: 5, playerName: "Ария" };
const H = 3600_000;
const store = createMemoryStore();
let t = new Date("2026-12-14T10:00:00Z");
const at = (ms) => (t = new Date(t.getTime() + ms));

let v = await getRaid(store, { playerId: P, member: mem, now: t });
assert.equal(v.maxTier, 0);
assert.equal(v.tiers[0].maxHp, RAID.tiers[0].hpPer * 5);
assert.equal(v.tiers[1].unlocked, false);
assert.equal(v.keys, 2);
assert.equal(v.resetsAt, "2026-12-15T00:00:00.000Z");
ok("view: hp, 2 keys, reset at UTC midnight");

let r = await recordHit(store, { playerId: P, member: mem, tier: 1, damage: 100, level: 20, now: at(10000) });
assert.equal(r.error, "tier_locked"); ok("locked tier");
r = await recordHit(store, { playerId: P, member: null, tier: 0, damage: 100, level: 20, now: at(10000) });
assert.equal(r.error, "not_member"); ok("non member");
r = await recordHit(store, { playerId: P, member: mem, tier: 0, damage: 999999, level: 20, name: "Ария", now: at(10000) });
assert.ok(r.ok && r.capped); assert.equal(r.damage, Math.round((3000 + 20 * 180) * 60));
assert.equal(r.view.keys, 1); assert.ok(r.view.nextKeyAt); ok("damage cap, key spent");
r = await recordHit(store, { playerId: P, member: mem, tier: 0, damage: 100, level: 20, name: "Ария", now: new Date(t.getTime() + 1000) });
assert.equal(r.error, "too_fast"); ok("gap");
r = await recordHit(store, { playerId: P, member: mem, tier: 0, damage: 2000, level: 20, name: "Ария", now: at(10000) });
assert.ok(r.ok); assert.equal(r.view.keys, 0);
r = await recordHit(store, { playerId: P, member: mem, tier: 0, damage: 100, level: 20, name: "Ария", now: at(10000) });
assert.equal(r.error, "no_keys"); ok("no keys");

// ключи: +1 за 6 часов, не больше 2
const B = 1_000_000;
let ks = keysState({ keys: 0, ts: B }, new Date(B + 6 * H + 5)); assert.equal(ks.keys, 1); assert.equal(ks.ts, B + 6 * H);
ks = keysState({ keys: 0, ts: B }, new Date(B + 30 * H)); assert.equal(ks.keys, 2);
ks = keysState({ keys: 1, ts: B }, new Date(B + 5 * H)); assert.equal(ks.keys, 1);
ok("key regen 6h, cap 2");

// в тот же день наград нет
v = await getRaid(store, { playerId: P, member: mem, now: at(10000) });
assert.equal(v.pending.length, 0);
r = await claimRewards(store, { playerId: P, member: mem, level: 20, now: t });
assert.equal(r.error, "nothing_to_claim"); ok("no claim before reset");

// после полуночи UTC: босс новый, награда за вчера доступна, ключи не сброшены
t = new Date("2026-12-15T00:30:00Z");
v = await getRaid(store, { playerId: P, member: mem, now: t });
assert.equal(v.day, "2026-12-15");
assert.equal(v.tiers[0].hp, v.tiers[0].maxHp);
assert.equal(v.keys, 2); // прошло больше 12 часов с первого боя
assert.equal(v.pending.length, 1); assert.equal(v.pending[0].killed, false);
const dmg = Math.round((3000 + 20 * 180) * 60) + 2000;
const expect = [0, 1, 2].filter((c) => dmg >= chestNeed(0, c)).length;
assert.equal(v.pending[0].chests, expect);
r = await claimRewards(store, { playerId: P, member: mem, level: 20, now: t });
assert.ok(r.ok); assert.equal(r.reward.chests, expect); assert.ok(r.reward.gold > 0);
r = await claimRewards(store, { playerId: P, member: mem, level: 20, now: t });
assert.equal(r.error, "nothing_to_claim"); ok("claim after reset, once");

// победа Пантеона → ×2 всем бившим, открывается следующая сложность
const mem2 = { ...mem, pantheonId: 8, count: 1 };
t = new Date("2026-12-15T08:00:00Z");
await recordHit(store, { playerId: P, member: mem2, tier: 0, damage: 50000, level: 20, name: "Ария", now: t });
let killed = false;
for (let k = 0; k < 4 && !killed; k += 1) {
  const rr = await recordHit(store, { playerId: Q, member: { ...mem2, playerName: "Бран" }, tier: 0, damage: 80000, level: 20, name: "Бран", now: at(7 * H) });
  killed = rr.killed;
}
assert.ok(killed); ok("boss killed");
v = await getRaid(store, { playerId: P, member: mem2, now: t });
assert.equal(v.maxTier, 1); assert.equal(v.tiers[1].unlocked, true); ok("next tier unlocked");
t = new Date("2026-12-17T01:00:00Z");
r = await claimRewards(store, { playerId: P, member: mem2, level: 20, now: t });
const single = dayReward(0, 50000, 0, false, 20);
assert.ok(r.ok); assert.equal(r.reward.gold, single.gold * 2); ok("kill doubles chests");
// старые уже открытые сундуки не выдаются повторно
assert.equal(dayReward(0, 999999, 3, false, 20).chests, 1);
assert.equal(raidDay(new Date("2026-12-14T23:59:00Z")), "2026-12-14");
assert.ok(chestNeed(4, 2) > chestNeed(0, 2));
ok("legacy mask, day key");
// после победы бить можно дальше: личный урон засчитывается, здоровье не уходит ниже нуля
{
  const m3 = { pantheonId: 9, pantheonName: "Тень", count: 1, playerName: "А" };
  let tt = new Date("2026-12-20T05:00:00Z");
  const a = await recordHit(store, { playerId: P, member: m3, tier: 0, damage: 300000, level: 20, name: "А", now: tt });
  assert.ok(a.ok && a.killed); assert.equal(a.damage, 300000);
  const b = await recordHit(store, { playerId: Q, member: m3, tier: 0, damage: 90000, level: 20, name: "Б", now: new Date(tt.getTime() + 60000) });
  assert.ok(b.ok && !b.killed); assert.equal(b.damage, 90000);
  assert.equal(b.view.tiers[0].hp, 0); assert.equal(b.view.tiers[0].myDamage, 90000);
  ok("hits after kill count for chests");
}
