import {
  createMemoryStore, addHeroXp, createPantheon, joinPantheon, leavePantheon, handleRequest, manageMember, updateSettings,
  contribute, upgradeBuilding, claimGift, getChat, postChat, report, getState, listPantheons, damageBonusPct,
  levelFromXp, seatsFor, upgradeCost, cleanPantheonName, hasBadWords, PANTHEON,
} from "../src/pantheon.js";
import { recordHit, createMemoryStore as bossStore, getWorldBoss } from "../src/world-boss.js";

let failed = 0;
function ok(cond, name) {
  if (cond) console.log("ok  ", name);
  else { console.log("FAIL", name); failed += 1; }
}
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const players = [];
for (let i = 1; i <= 60; i++) players.push({ id: id(i), name: "Герой" + i, classId: "guardian", level: 10 + i });
const store = createMemoryStore({ players });
const t0 = new Date("2026-12-03T10:00:00Z");

ok(levelFromXp(0) === 1 && levelFromXp(99999) === 1 && levelFromXp(100000) === 2 && levelFromXp(400000) === 3, "level thresholds");
ok(levelFromXp(10 ** 9) === PANTHEON.maxLevel, "level capped");
ok(seatsFor(1, 0) === 10 && seatsFor(3, 2) === 16 && seatsFor(10, 10) === 39 && seatsFor(10, 99) === PANTHEON.maxSeats, "seats grow with level and council");
ok(upgradeCost(0) === 1000 && upgradeCost(1) === 4000, "upgrade cost");
ok(!cleanPantheonName("ab").ok && !cleanPantheonName("x".repeat(21)).ok && !cleanPantheonName("<b>hi</b>").ok, "bad names rejected");
ok(cleanPantheonName("  Стражи   Эха ").name === "Стражи Эха", "name whitespace normalized");
ok(hasBadWords("х у й") && hasBadWords("ПИЗДЕЦ") && !hasBadWords("Стражи Эха"), "bad words filter");

let r = await createPantheon(store, { playerId: id(1), name: "Стражи Эха", emblem: "tower", description: "Мы держим стену", open: true, now: t0 });
ok(r.ok && r.state.me.name === "Стражи Эха" && r.state.me.myRole === "leader" && r.state.me.seats === 10, "create pantheon (10 seats)");
ok(r.cost.etherit === PANTHEON.createCostEtherit, "create reports Etherit cost");
r = await createPantheon(store, { playerId: id(2), name: "стражи  эха", now: t0 });
ok(!r.ok && r.error === "name_taken", "duplicate name (case/space insensitive) rejected");
r = await createPantheon(store, { playerId: id(1), name: "Другой", now: t0 });
ok(!r.ok && r.error === "already_member", "member cannot create second");
r = await createPantheon(store, { playerId: id(2), name: "Грязный пиздец", now: t0 });
ok(!r.ok && r.error === "bad_name_words", "bad word name rejected");
r = await createPantheon(store, { playerId: id(99), name: "Призраки", now: t0 });
ok(!r.ok && r.error === "unknown_player", "unknown player rejected");

const pid = (await listPantheons(store, {})).pantheons[0].id;
for (let i = 2; i <= 10; i++) { r = await joinPantheon(store, { playerId: id(i), pantheonId: pid, now: t0 }); }
ok(r.ok && r.joined, "players 2..10 join open pantheon");
r = await joinPantheon(store, { playerId: id(11), pantheonId: pid, now: t0 });
ok(!r.ok && r.error === "full", "11th member rejected: full");

// закрытый набор
r = await updateSettings(store, { playerId: id(1), open: false, now: t0 });
ok(r.ok && r.state.me.open === false, "leader closes recruitment");
r = await updateSettings(store, { playerId: id(5), open: true, now: t0 });
ok(!r.ok && r.error === "forbidden", "plain member cannot change settings");

// казна и рост мест
r = await contribute(store, { playerId: id(2), amount: 50, now: t0 });
ok(!r.ok && r.error === "amount_too_small", "tiny contribution rejected");
r = await contribute(store, { playerId: id(2), amount: 2500, now: t0 });
ok(r.ok && r.state.me.level === 1 && r.state.me.treasury === 2500 && r.state.me.xp === 0, "gold contribution fills treasury, not pantheon xp");
r = await addHeroXp(store, { playerId: id(2), amount: 50000, now: t0 });
ok(r.ok && r.added === 50000, "hero xp adds pantheon xp");
r = await addHeroXp(store, { playerId: id(3), amount: 999999, now: t0 });
ok(r.ok && r.added === PANTHEON.xpPerRequestMax && r.capped, "xp per request capped");
await addHeroXp(store, { playerId: id(3), amount: 50000, now: t0 });
await addHeroXp(store, { playerId: id(3), amount: 50000, now: t0 });
r = await addHeroXp(store, { playerId: id(3), amount: 50000, now: t0 });
ok(r.ok && r.added === 50000 && !r.capped, "last xp chunk before daily cap");
r = await addHeroXp(store, { playerId: id(3), amount: 50000, now: t0 });
ok(r.ok && r.added === 0 && r.capped, "xp daily cap reached");
r = await addHeroXp(store, { playerId: id(60), amount: 100, now: t0 });
ok(!r.ok && r.error === "not_member", "outsider cannot add xp");
const stx = await getState(store, { playerId: id(1), now: t0 });
ok(stx.me.level === 2, "pantheon levels up from hero xp (" + stx.me.xp + ")");
r = await upgradeBuilding(store, { playerId: id(2), building: "council", now: t0 });
ok(!r.ok && r.error === "forbidden", "member cannot upgrade");
r = await upgradeBuilding(store, { playerId: id(1), building: "council", now: t0 });
ok(r.ok && r.state.me.buildings.council.level === 1 && r.state.me.treasury === 1500 && r.state.me.seats === 10 + 1 + 2, "council upgrade: +2 seats, pays treasury");
r = await upgradeBuilding(store, { playerId: id(1), building: "council", now: t0 });
ok(!r.ok && r.error === "not_enough", "not enough treasury");
r = await contribute(store, { playerId: id(3), amount: 6000, now: t0 });
r = await upgradeBuilding(store, { playerId: id(1), building: "council", now: t0 });
ok(r.ok && r.state.me.buildings.council.level === 2, "council level 2");
r = await upgradeBuilding(store, { playerId: id(1), building: "council", now: t0 });
ok(!r.ok && (r.error === "pantheon_level_low" || r.error === "not_enough"), "building level cannot pass pantheon level");
r = await contribute(store, { playerId: id(4), amount: 100000, now: t0 });
r = await contribute(store, { playerId: id(4), amount: 100000, now: t0 });
r = await contribute(store, { playerId: id(4), amount: 1000, now: t0 });
ok(!r.ok && r.error === "day_limit", "daily contribution limit");

// заявки
r = await joinPantheon(store, { playerId: id(11), pantheonId: pid, now: t0 });
ok(r.ok && r.requested, "closed pantheon: join becomes a request");
let st = await getState(store, { playerId: id(1), now: t0 });
ok(st.me.requests.length === 1, "leader sees the request");
st = await getState(store, { playerId: id(5), now: t0 });
ok(st.me.requests.length === 0, "plain member does not see requests");
const rid = (await getState(store, { playerId: id(1), now: t0 })).me.requests[0].rid;
r = await handleRequest(store, { playerId: id(1), rid, accept: true, now: t0 });
ok(r.ok && r.state.me.count === 11, "request accepted -> member");

// управление
const mid5 = r.state.me.members.find((m) => m.name === "Герой5").mid;
r = await manageMember(store, { playerId: id(1), action: "promote", mid: mid5, now: t0 });
ok(r.ok && r.state.me.members.find((m) => m.mid === mid5).role === "elder", "promote to elder");
const mid6 = r.state.me.members.find((m) => m.name === "Герой6").mid;
r = await manageMember(store, { playerId: id(5), action: "kick", mid: mid6, now: t0 });
ok(r.ok && r.state.me.count === 10, "elder kicks a member");
r = await manageMember(store, { playerId: id(5), action: "kick", mid: r.state.me.members.find((m) => m.role === "leader").mid, now: t0 });
ok(!r.ok && r.error === "forbidden", "elder cannot kick the leader");
r = await joinPantheon(store, { playerId: id(6), pantheonId: pid, now: t0 });
ok(!r.ok && r.error === "cooldown", "kicked player is on cooldown");

// лидер
r = await leavePantheon(store, { playerId: id(1), now: t0 });
ok(!r.ok && r.error === "leader_must_transfer", "leader cannot leave without transfer");
r = await manageMember(store, { playerId: id(1), action: "transfer", mid: mid5, now: t0 });
ok(r.ok && r.state.me.myRole === "elder", "transfer leadership");
r = await leavePantheon(store, { playerId: id(1), now: t0 });
ok(r.ok, "former leader leaves");
r = await createPantheon(store, { playerId: id(1), name: "Новые Стражи", now: new Date(t0.getTime() + 3600_000) });
ok(!r.ok && r.error === "cooldown", "leave cooldown blocks creating");
r = await createPantheon(store, { playerId: id(1), name: "Новые Стражи", now: new Date(t0.getTime() + 13 * 3600_000) });
ok(r.ok, "cooldown expires after 12h");

// дар
r = await claimGift(store, { playerId: id(2), now: t0 });
ok(r.ok && r.gold === 100, "daily gift 100 gold at treasury 0");
r = await claimGift(store, { playerId: id(2), now: t0 });
ok(!r.ok && r.error === "already_claimed", "gift only once a day");
r = await claimGift(store, { playerId: id(2), now: new Date(t0.getTime() + 24 * 3600_000) });
ok(r.ok, "gift again next day");

// чат
r = await postChat(store, { playerId: id(2), text: "Привет, Пантеон!", now: t0 });
ok(r.ok, "chat post");
r = await postChat(store, { playerId: id(2), text: "ещё", now: new Date(t0.getTime() + 500) });
ok(!r.ok && r.error === "too_fast", "chat rate limit");
r = await postChat(store, { playerId: id(3), text: "ты пиздец", now: t0 });
let chat = await getChat(store, { playerId: id(4), since: 0 });
ok(chat.ok && chat.messages.length === 2 && chat.messages[1].text.indexOf("*") >= 0, "bad words masked in chat");
ok(chat.messages[0].mine === false, "mine flag is per viewer");
const mid1 = chat.messages[0].id;
await report(store, { playerId: id(3), kind: "chat", target: mid1 });
await report(store, { playerId: id(4), kind: "chat", target: mid1 });
r = await report(store, { playerId: id(4), kind: "chat", target: mid1 });
ok(r.ok && r.duplicate, "duplicate report ignored");
await report(store, { playerId: id(7), kind: "chat", target: mid1 });
chat = await getChat(store, { playerId: id(4), since: 0 });
ok(chat.messages.every((m) => m.id !== mid1), "message hidden after 3 reports");
r = await postChat(store, { playerId: id(50), text: "чужой", now: t0 });
ok(!r.ok && r.error === "not_member", "outsider cannot post");

// бонусы
r = await upgradeBuilding(store, { playerId: id(5), building: "bastion", now: t0 });
st = await getState(store, { playerId: id(2), now: t0 });
ok(st.me.bonuses.bossDamagePct === (r.ok ? 2 : 0), "bastion bonus matches level");
await contribute(store, { playerId: id(2), amount: 60000, now: t0 });
await upgradeBuilding(store, { playerId: id(5), building: "bastion", now: t0 });
await upgradeBuilding(store, { playerId: id(5), building: "bastion", now: t0 });
const pct = await damageBonusPct(store, id(2));
ok(pct >= 4, "damageBonusPct reflects bastion (" + pct + "%)");

// урон по боссу с бонусом
const bs = bossStore();
const now = new Date("2026-12-03T10:00:00Z");
await getWorldBoss(bs, { playerId: id(2), now });
const a = await recordHit(bs, { playerId: id(2), name: "Герой2", damage: 1000, level: 20, now, bonusPct: 0 });
const b = await recordHit(bs, { playerId: id(3), name: "Герой3", damage: 1000, level: 20, now, bonusPct: 10 });
ok(a.ok && a.damage === 1000 && b.ok && b.damage === 1100, "world boss damage gets pantheon bonus");

{
  const idA = id(901), idB = id(902), idC = id(903);
  const st = createMemoryStore({ players: [
    { id: idA, name: "Один", classId: "guardian", level: 13, userId: "u1" },
    { id: idB, name: "Один", classId: "guardian", level: 13, userId: "u1" },
    { id: idC, name: "Другой", classId: "guardian", level: 5, userId: "u2" },
  ] });
  const pr = await createPantheon(st, { playerId: idA, name: "Один аккаунт", emblem: "flame", description: "", open: true });
  const j1 = await joinPantheon(st, { playerId: idB, pantheonId: pr.state.me.id });
  ok(!j1.ok && j1.error === "account_in_pantheon", "second hero of same account cannot join the same pantheon");
  const j2 = await joinPantheon(st, { playerId: idC, pantheonId: pr.state.me.id });
  ok(j2.ok, "hero of another account can join");
  const c2 = await createPantheon(st, { playerId: idB, name: "Второй", emblem: "flame", description: "", open: true });
  ok(!c2.ok && c2.error === "account_in_pantheon", "second hero of same account cannot create another pantheon");
}

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
