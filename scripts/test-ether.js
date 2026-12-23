// Кошелёк Эфирита: правила начислений и совпадение таблиц сервера с игрой.
import fs from "node:fs";
import { cleanOps, judge, QUEST_ETHER, GIFT_ETHER, PASS_ETHER, PASS_GOLD_ETHER, passMaxLevel } from "../src/ether.js";

let failed = 0;
const check = (name, cond) => { if (cond) console.log("ok  ", name); else { failed += 1; console.error("FAIL", name); } };
const now = Date.parse("2026-12-22T10:00:00Z"), DAY = 86400_000;
const j = (i, n, extra) => judge({ i, n }, { now, ...extra });

check("spend accepted", j("s:craft:abc", -12) === -12);
check("spend cannot add", j("s:craft:abc", 12) === null);
check("unknown source rejected", j("bonus:1", 500) === null && j("quest:toString", 5) === null);
check("quest pays the table amount", j("quest:act3", 9999) === 15);
check("daily pays 1", j("daily:2026-12-22:t1", 500) === 1);
check("daily: fifth task rejected", j("daily:2026-12-22:t5", 1) === null);
check("daily: future and old days rejected", j("daily:2026-12-23:t1", 1) === null && j("daily:2026-12-01:t1", 1) === null);
check("streak is capped", j("streak:2026-12-22", 100) === 3);
check("gift pays the table amount", j("gift:0:6", 999) === 10 && j("gift:0:5", 10) === null);
check("gift doubles only during the event", j("gift:0:6", 20, { giftX2: true }) === 20 && j("gift:0:6", 20) === 10);
check("gift too soon rejected", j("gift:0:13", 15, { gifts: [{ idx: 6, at: now - DAY }] }) === null && j("gift:1:6", 10, { gifts: [{ idx: 6, at: now - 10 * DAY }] }) === null);
check("gift after a week accepted", j("gift:0:13", 15, { gifts: [{ idx: 6, at: now - 7 * DAY }] }) === 15);
const seasons = [{ id: "s1", starts: now - 6 * DAY, ends: now + DAY }], own = [{ ...seasons[0], owned: true }];
check("pass only for a real season", j("pass:s1:9", 99, { seasons }) === 15 && j("pass:s2:9", 15, { seasons }) === null && j("pass:s1:5", 15, { seasons }) === null);
check("gold track pays only its owner", j("passg:s1:0", 999, { seasons }) === null && j("passg:s1:0", 999, { seasons: own }) === 50);
check("pass level cannot outrun the calendar", j("pass:s1:39", 30, { seasons }) === null);
check("honest pace always fits", Array.from({ length: 30 }, (_, d) => 2 * (d + 1) + 3 * (Math.floor(d / 7) + 2) <= passMaxLevel(d * DAY)).every(Boolean));
check("ops cleaned", cleanOps([{ i: "s:a:1", n: -1 }, { i: "s:a:1", n: -1 }, { i: "<b>", n: 1 }, null, { i: "s:a:2", n: "x" }]).length === 1);

// числа в игре и на сервере должны совпадать
const file = fs.existsSync("public/beta.html") ? "public/beta.html" : "public/index.html";
const html = fs.readFileSync(file, "utf8");
const table = (name) => {
  const src = html.slice(html.indexOf("const " + name + " = ["));
  const body = src.slice(src.indexOf("["), src.indexOf("\n];") + 2);
  return Object.fromEntries(new Function("return " + body)().map((d, i) => [i, d]).filter(([, d]) => d.kind === "etherit").map(([i, d]) => [i, d.n]));
};
check("gift table matches the game", JSON.stringify(table("GIFT_DAYS")) === JSON.stringify(GIFT_ETHER));
if (html.includes("const PASS_GOLD")) {
  check("free track matches the game", JSON.stringify(table("PASS_FREE")) === JSON.stringify(PASS_ETHER));
  check("gold track matches the game", JSON.stringify(table("PASS_GOLD")) === JSON.stringify(PASS_GOLD_ETHER));
  check("both tracks have 50 rewards", ["PASS_FREE", "PASS_GOLD"].every((n) => { const src = html.slice(html.indexOf("const " + n + " = [")); return new Function("return " + src.slice(src.indexOf("["), src.indexOf("\n];") + 2))().length === 50; }));
}
const quests = [...html.matchAll(/rewards: \{ experience: \d+, gold: \d+, etherit: (\d+)/g)].map((m) => Number(m[1]));
check("quest rewards match the game", JSON.stringify(quests) === JSON.stringify(Object.values(QUEST_ETHER)));
if (html.includes("const Ether = {")) {
  const raw = html.match(/GameState\.etherit\s*-=|GameState\.etherit = Math\.max\(0, \(GameState\.etherit \|\| 0\) - /g) || [];
  check("no spending past the wallet", raw.length === 2); // сам Ether.spend и основание Пантеона (списывает сервер)
}
if (failed) process.exit(1);
