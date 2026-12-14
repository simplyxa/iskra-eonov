import assert from "node:assert/strict";
import { createMemoryStore, getRaid, recordHit, claimChest, raidWeek, RAID, chestNeed } from "../src/raid.js";
const ok = (n) => console.log("ok  ", n);
const P = "33333333-3333-4333-8333-333333333333";
const Q = "44444444-4444-4444-8444-444444444444";
const mem = { pantheonId: 7, pantheonName: "Искра", count: 2, playerName: "Ария" };
const store = createMemoryStore();
let t = new Date("2026-12-14T10:00:00Z");
const step = () => { t = new Date(t.getTime() + 10000); return t; };
let v = await getRaid(store, { playerId: P, member: mem, now: t });
assert.equal(v.maxTier, 0);
assert.equal(v.tiers[0].maxHp, RAID.tiers[0].hpPer * 3);
assert.equal(v.tiers[1].unlocked, false);
ok("view + min members hp");
let r = await recordHit(store, { playerId: P, member: mem, tier: 1, damage: 100, level: 20, name: "Ария", now: step() });
assert.equal(r.error, "tier_locked"); ok("locked tier");
r = await recordHit(store, { playerId: P, member: null, tier: 0, damage: 100, level: 20, now: step() });
assert.equal(r.error, "not_member"); ok("non member");
r = await recordHit(store, { playerId: P, member: mem, tier: 0, damage: 999999, level: 20, name: "Ария", now: step() });
assert.ok(r.ok && r.capped); assert.equal(r.damage, Math.round((3000 + 20 * 180) * 1.1)); ok("damage cap");
r = await recordHit(store, { playerId: P, member: mem, tier: 0, damage: 100, level: 20, name: "Ария", now: new Date(t.getTime() + 1000) });
assert.equal(r.error, "too_fast"); ok("gap");
await recordHit(store, { playerId: P, member: mem, tier: 0, damage: 4600, level: 20, name: "Ария", now: step() });
await recordHit(store, { playerId: P, member: mem, tier: 0, damage: 4600, level: 20, name: "Ария", now: step() });
r = await recordHit(store, { playerId: P, member: mem, tier: 0, damage: 4600, level: 20, name: "Ария", now: step() });
assert.equal(r.error, "no_attempts"); ok("3 attempts per day");
// chest by damage
let c = await claimChest(store, { playerId: P, member: mem, tier: 0, chest: 0, level: 20, now: step() });
assert.ok(c.ok, JSON.stringify(c)); assert.ok(c.reward.gold > 0);
c = await claimChest(store, { playerId: P, member: mem, tier: 0, chest: 0, level: 20, now: step() });
assert.equal(c.error, "already_claimed");
c = await claimChest(store, { playerId: P, member: mem, tier: 0, chest: 2, level: 20, now: step() });
assert.ok(c.ok && c.reward.gear === "rare");
c = await claimChest(store, { playerId: Q, member: mem, tier: 0, chest: 0, level: 20, now: step() });
assert.equal(c.error, "no_participation"); ok("damage chests");
// kill over next days, by second player
let day = new Date("2026-12-15T10:00:00Z");
let killed = false;
for (let d = 0; d < 6 && !killed; d += 1) {
  for (let k = 0; k < 3 && !killed; k += 1) {
    const now = new Date(day.getTime() + d * 86400000 + k * 20000);
    const rr = await recordHit(store, { playerId: Q, member: { ...mem, playerName: "Бран" }, tier: 0, damage: 4600, level: 20, name: "Бран", now });
    killed = rr.killed;
  }
}
assert.ok(killed); ok("boss killed");
t = new Date("2026-12-20T20:00:00Z");
v = await getRaid(store, { playerId: P, member: mem, now: t });
assert.equal(v.maxTier, 1); assert.equal(v.tiers[1].unlocked, true); ok("next tier unlocked");
c = await claimChest(store, { playerId: P, member: mem, tier: 0, chest: "kill", level: 20, now: t });
assert.ok(c.ok && c.reward.gear === "epic"); ok("kill chest");
// weekly reset keeps unlock
const next = new Date("2026-12-21T10:00:00Z");
assert.notEqual(raidWeek(next), raidWeek(t));
v = await getRaid(store, { playerId: P, member: mem, now: next });
assert.equal(v.tiers[0].killed, false); assert.equal(v.tiers[0].hp, v.tiers[0].maxHp); assert.equal(v.maxTier, 1); ok("weekly reset");
assert.ok(chestNeed(4, 2) > chestNeed(0, 2));
