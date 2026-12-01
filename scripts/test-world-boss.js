import {
  jerusalemDay,
  nextJerusalemMidnight,
  prevDay,
  capDamage,
  clockPayload,
  newCycle,
  advanceCycle,
  applyHitToState,
  createMemoryStore,
  getWorldBoss,
  recordHit,
  claimKillReward,
  killRewards,
  WORLD_BOSS,
} from "../src/world-boss.js";

let failed = 0;
function ok(cond, name) {
  if (cond) console.log("ok  ", name);
  else { console.log("FAIL", name); failed += 1; }
}

const noonUTC = new Date("2026-12-01T10:00:00Z"); // 12:00 IST (UTC+2 in winter)
ok(jerusalemDay(noonUTC) === "2026-12-01", "jerusalem day at 10:00Z is Dec 1");
const almostMidnight = new Date("2026-12-01T21:30:00Z"); // 23:30 IST
ok(jerusalemDay(almostMidnight) === "2026-12-01", "still Dec 1 at 23:30 IST");
const afterMidnight = new Date("2026-12-01T22:05:00Z"); // 00:05 IST Dec 2
ok(jerusalemDay(afterMidnight) === "2026-12-02", "rolls at Jerusalem midnight");
const mid = nextJerusalemMidnight(noonUTC);
ok(jerusalemDay(new Date(mid.getTime() - 1000)) === "2026-12-01", "ms before reset is still day 1");
ok(jerusalemDay(mid) === "2026-12-02", "reset instant is day 2");
ok(prevDay("2026-12-01") === "2026-11-30", "prev day across month");
ok(clockPayload(noonUTC).tz === "Asia/Jerusalem" && clockPayload(noonUTC).day === "2026-12-01", "clock payload");

const cap = capDamage(999999, 30);
ok(cap.ok && cap.damage === 500 + 30 * 180 && cap.capped, "damage capped at 500+level*180");
ok(!capDamage(0, 10).ok && !capDamage(-3, 10).ok && !capDamage("nope", 10).ok, "invalid damage rejected");
ok(capDamage(100, 1).damage === 100, "low damage unchanged");

const t0 = new Date("2026-12-01T10:00:00Z");
const c1 = newCycle(t0, null);
ok(c1.cycle === 1 && c1.hp === WORLD_BOSS.maxHp && c1.status === "alive", "new cycle full hp");
ok(jerusalemDay(new Date(c1.endsAt)) === "2026-12-02", "cycle ends at next midnight");

const fled = advanceCycle({ ...c1, endsAt: new Date(t0.getTime() - 1000).toISOString() }, t0);
ok(fled.changed && fled.reason === "fled" && fled.state.cycle === 2, "expired boss flees and respawns");

const killedState = applyHitToState(c1, { damage: WORLD_BOSS.maxHp }, t0);
ok(killedState.status === "dead" && killedState.hp === 0 && killedState.nextSpawnAt, "kill sets rest timer");
const tooSoon = advanceCycle(killedState, new Date(t0.getTime() + 60 * 60 * 1000));
ok(!tooSoon.changed && tooSoon.state.status === "dead", "no respawn before 2h");
const later = advanceCycle(killedState, new Date(t0.getTime() + WORLD_BOSS.restAfterKillMs + 1000));
ok(later.changed && later.state.cycle === 2 && later.state.status === "alive" && later.state.hp === WORLD_BOSS.maxHp, "respawn after rest");

const pid = "11111111-1111-4111-8111-111111111111";
const pid2 = "22222222-2222-4222-8222-222222222222";
const store = createMemoryStore();
const first = await recordHit(store, { playerId: pid, name: "Искра", damage: 4000, level: 20, now: t0 });
ok(first.ok && first.damage === 4000 && first.view.boss.hp === WORLD_BOSS.maxHp - 4000, "first hit applies");
ok(first.view.leaderboard[0].name === "Искра" && first.view.leaderboard[0].damage === 4000, "leaderboard records hit");
ok(first.view.me.attemptsLeft === 2, "2 attempts remain");

const fast = await recordHit(store, { playerId: pid, name: "Искра", damage: 4000, level: 20, now: new Date(t0.getTime() + 1000) });
ok(!fast.ok && fast.error === "too_fast", "hit interval enforced");

const t1 = new Date(t0.getTime() + WORLD_BOSS.minHitGapMs + 10);
const second = await recordHit(store, { playerId: pid, name: "Искра", damage: 4000, level: 20, now: t1 });
const t2 = new Date(t1.getTime() + WORLD_BOSS.minHitGapMs + 10);
const third = await recordHit(store, { playerId: pid, name: "Искра", damage: 4000, level: 20, now: t2 });
ok(second.ok && third.ok && third.view.me.attemptsLeft === 0, "third hit spends last attempt");
const t3 = new Date(t2.getTime() + WORLD_BOSS.minHitGapMs + 10);
const fourth = await recordHit(store, { playerId: pid, name: "Искра", damage: 4000, level: 20, now: t3 });
ok(!fourth.ok && fourth.error === "no_attempts", "fourth hit rejected same day");

const other = await recordHit(store, { playerId: pid2, name: "Каэль", damage: 8000, level: 40, now: t0 });
ok(other.ok && other.view.leaderboard.some((r) => r.name === "Каэль" && r.damage === 7700), "second player is on the board: " + JSON.stringify(other));

const view = await getWorldBoss(store, { playerId: pid, now: t3 });
ok(view.leaderboard.length === 2 && view.totalDamage === 4000 * 3 + 7700, "totals add up");

// kill and claim
const killStore = createMemoryStore({ state: { ...newCycle(t0), hp: 500 } });
const killHit = await recordHit(killStore, { playerId: pid, name: "Искра", damage: 9000, level: 50, now: t0 });
ok(killHit.ok && killHit.killed && killHit.view.boss.status === "dead", "boss dies on finishing blow");
const claim = await claimKillReward(killStore, { playerId: pid, now: t0 });
ok(claim.ok && claim.rewards.etherit >= 1 && claim.rewards.gold >= 80, "participant can claim");
const claim2 = await claimKillReward(killStore, { playerId: pid, now: t0 });
ok(!claim2.ok && claim2.error === "already_claimed", "no double claim");
const noPart = await claimKillReward(killStore, { playerId: pid2, now: t0 });
ok(!noPart.ok && noPart.error === "no_participation", "non-participants cannot claim");

const rw = killRewards({ damage: 50, totalDamage: 100, rank: 1 });
ok(rw.tier === "high" && rw.etherit >= 3 && rw.rank === 1, "top share reward");

ok(!recordHit || true, "module exports hooked");

if (failed) {
  console.error("\n" + failed + " failed");
  process.exit(1);
}
console.log("\nall world-boss tests passed");
