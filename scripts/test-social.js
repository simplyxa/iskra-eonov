import {
  createMemorySocialStore, heroProfile, findHeroes, friendsList, friendAction, badges,
  sendMail, lootMail, mailList, mailClaim, mailDelete, mailRead, cleanLootItem, cleanBody, SOCIAL,
} from "../src/social.js";

let fails = 0;
const ok = (c, n) => { console.log((c ? "ok   " : "FAIL ") + n); if (!c) fails++; };

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const item = { s: "chest", r: "rare", l: 12, b: { vitality: 9 }, p: 2, z: "lower_streets", d: 1 };
const players = [
  { id: A, hid: 10001, name: "Арон", classId: "guardian", data: { player: { level: 12, power: 40, vitality: 30, maxHealth: 900, equipment: { chest: "h_abc123", mainhand: "rusty_sword" }, gender: "male" }, itemCatalog: { h_abc123: item } } },
  { id: B, hid: 10002, name: "Бета", classId: "guardian", data: { player: { level: 5 } } },
  { id: C, hid: 10003, name: "Злодей", classId: "guardian", bannedAt: new Date(), data: { player: { level: 3 } } },
];
const store = createMemorySocialStore(players, { [A]: { id: 7, name: "Эхо", emblem: "flame", role: "leader" } });

// профиль
const prof = await heroProfile(store, { hid: 10001, playerId: null });
ok(prof.ok && prof.hero.name === "Арон" && prof.hero.level === 12 && prof.hero.pantheon.id === 7, "guest sees profile");
ok(!("id" in prof.hero) && !JSON.stringify(prof).includes(A), "profile hides playerId");
ok(prof.hero.equipment.chest.rec.r === "rare" && prof.hero.equipment.mainhand.rec === null, "equipment with catalog records");
ok(prof.hero.might > 0 && prof.relation === null, "might and no relation for guest");
ok((await heroProfile(store, { hid: 10001, playerId: A })).relation === "self", "self relation");
ok((await heroProfile(store, { hid: 10003 })).error === "no_hero", "banned hero hidden");
ok((await findHeroes(store, { q: "ар" })).heroes.length === 1, "find by name prefix");
ok((await findHeroes(store, { q: "#10002" })).heroes[0].name === "Бета", "find by number");

// друзья
ok((await friendAction(store, { playerId: A, hid: 10001, action: "add" })).error === "self", "no self friend");
ok((await friendAction(store, { playerId: A, hid: 10002, action: "add" })).relation === "out", "request sent");
ok((await badges(store, { playerId: B })).friends === 1, "badge for incoming request");
let fl = await friendsList(store, { playerId: B });
ok(fl.incoming.length === 1 && fl.incoming[0].hid === 10001, "incoming listed");
ok((await friendAction(store, { playerId: B, hid: 10001, action: "accept" })).relation === "friend", "accepted");
fl = await friendsList(store, { playerId: A });
ok(fl.friends.length === 1 && fl.friends[0].name === "Бета" && !fl.incoming.length, "friends after accept");
ok((await heroProfile(store, { hid: 10002, playerId: A })).relation === "friend", "profile shows friend");
await friendAction(store, { playerId: B, hid: 10001, action: "remove" });
ok((await friendsList(store, { playerId: A })).friends.length === 0, "removed");
await friendAction(store, { playerId: A, hid: 10002, action: "add" });
ok((await friendAction(store, { playerId: B, hid: 10001, action: "add" })).relation === "friend", "mutual add = friends");

// письма
const now = new Date("2026-12-20T12:00:00Z");
ok((await sendMail(store, { playerId: A, to: "бета", subject: "Привет", body: "Строка 1\n\n\n\nСтрока 2", now })).ok, "mail by name");
let box = await mailList(store, { playerId: B, now });
ok(box.letters.length === 1 && box.letters[0].body === "Строка 1\n\nСтрока 2" && box.letters[0].fromHid === undefined || box.letters[0].from === "Арон", "letter delivered");
ok(box.unread === 1, "unread counted");
await mailRead(store, { playerId: B, id: box.letters[0].id });
ok((await mailList(store, { playerId: B, now })).unread === 0, "read clears unread");
ok((await sendMail(store, { playerId: A, to: "#10003", subject: "x", body: "y", now })).error === "no_hero", "cannot mail banned");
ok((await sendMail(store, { playerId: A, to: "Бета", subject: "x", body: "  ", now })).error === "empty", "empty body refused");
ok((await mailClaim(store, { playerId: B, id: box.letters[0].id, now })).error === "already_claimed", "nothing to claim in text letter");

// добыча по почте
const loot = await lootMail(store, { playerId: A, source: "hunt", items: [{ id: "h_new1", rec: { ...item, evil: 1 } }, { id: "bad id", rec: item }, { id: "h_new2", rec: { s: "boots", r: "epic", l: 5, b: {} } }], now });
ok(loot.ok && loot.count === 2, "loot mail keeps valid items only");
box = await mailList(store, { playerId: A, now });
const lm = box.letters.find((m) => m.kind === "loot");
ok(lm && lm.from === "Охота" && lm.subject.includes("2 вещи") && !("evil" in lm.items[0].rec), "loot letter shape");
ok((await mailDelete(store, { playerId: A, id: lm.id })).error === "has_items", "cannot delete unclaimed loot");
const cl = await mailClaim(store, { playerId: A, id: lm.id, now });
ok(cl.ok && cl.items.length === 2, "claim returns items");
ok((await mailClaim(store, { playerId: A, id: lm.id, now })).error === "already_claimed", "claim only once");
ok((await mailDelete(store, { playerId: A, id: lm.id })).ok, "delete after claim");
const later = new Date(now.getTime() + (SOCIAL.mailDays + 1) * 86400000);
ok((await mailList(store, { playerId: B, now: later })).letters.length === 0, "letters expire after 7 days");
await lootMail(store, { playerId: A, items: [{ id: "h_x1x1", rec: item }], now });
const old = (await mailList(store, { playerId: A, now })).letters[0];
ok((await mailClaim(store, { playerId: A, id: old.id, now: later })).error === "already_claimed", "expired loot cannot be claimed");

ok(cleanLootItem({ id: "h_ab12", rec: { base: "rusty_sword" } }) === null, "base items refused");
ok(cleanLootItem({ id: "h_ab12", rec: { s: "chest", r: "divine", l: 3 } }) === null, "unknown rarity refused");
ok(cleanBody("a\u0000b") === "a b", "control chars stripped");

if (fails) process.exit(1);
