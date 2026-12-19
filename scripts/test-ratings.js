import { heroRatings, pantheonRatings, HERO_KINDS } from "../src/ratings.js";
let fails = 0;
const ok = (c, n) => { console.log((c ? "ok   " : "FAIL ") + n); if (!c) fails++; };
const me = "11111111-1111-4111-8111-111111111111";
const seen = [];
const sql = (a, ...vals) => {
  const q = Array.isArray(a) ? a.join("?") : a;
  seen.push(q);
  if (q.includes("ORDER BY v DESC")) return Promise.resolve([
    { id: "aaaaaaaa-1111-4111-8111-111111111111", name: "Top", class_id: "guardian", v: "999.4", level: "40", rank: "Звезда", av: null, av_class: "guardian", av_gender: "male", av_frame: "base" },
  ]);
  if (q.includes("WITH m AS")) return Promise.resolve([{ v: "120", above: "41" }]);
  if (q.includes("FROM pantheons g LEFT JOIN")) return Promise.resolve([{ id: 3, name: "Эхо", emblem: "flame", xp: "5000", leader: "Top", members: "7" }]);
  if (q.includes("FROM pantheon_members WHERE player_id")) return Promise.resolve([{ pantheon_id: 9 }]);
  if (q.includes("x.xp > g.xp")) return Promise.resolve([{ name: "Мои", xp: "10", above: "12" }]);
  return Promise.resolve([]);
};
const h = await heroRatings(sql, "might", me);
ok(h.ok && h.list.length === 1 && h.list[0].value === 999 && h.list[0].place === 1 && !("id" in h.list[0]), "hero list");
ok(h.me && h.me.place === 42 && h.me.value === 120, "my place outside top");
ok(seen.some((q) => q.includes("* 0.12")), "might formula used");
const bad = await heroRatings(sql, "drop table", null);
ok(bad.kind === "might", "unknown kind falls back");
ok(Object.keys(HERO_KINDS).length === 5, "five hero tabs");
const pr = await pantheonRatings(sql, me);
ok(pr.list[0].level >= 1 && pr.list[0].members === 7 && pr.mine && pr.mine.place === 13, "pantheon list and my pantheon");
if (fails) process.exit(1);
