import { parseChangelog, formatDay, dueDay, publishChangelog } from "../src/changelog.js";
let fails = 0;
const check = (name, ok) => { console.log((ok ? "ok   " : "FAIL ") + name); if (!ok) fails += 1; };
const text = "# x\nintro\n\n## 2026-12-18\n- one\n- two\n\n## 2026-12-19\n- three\n";
const p = parseChangelog(text);
check("parse days", p["2026-12-18"].length === 2 && p["2026-12-19"][0] === "- three");
const f = formatDay("2026-12-18", p["2026-12-18"]);
check("format title and bullets", f.startsWith("Обновления за 18 декабря:") && f.includes("• one") && f.includes("• two"));
check("not due before 19:00 Jerusalem", dueDay(new Date("2026-12-18T16:59:00Z")) === null);
check("due at 19:00 Jerusalem", dueDay(new Date("2026-12-18T17:00:00Z")) === "2026-12-18");
// фальшивый sql: тема создаётся один раз, повтор в тот же день не пишет
const calls = [];
const claimed = new Set();
let threadId = null;
const sql = (strings, ...vals) => {
  const q = strings.join("?");
  calls.push(q);
  if (q.includes("FROM players p JOIN users")) return Promise.resolve([{ id: "a", name: "Admin", class_id: "guardian" }]);
  if (q.includes("INSERT INTO app_migrations")) { const k = vals[0]; if (claimed.has(k)) return Promise.resolve([]); claimed.add(k); return Promise.resolve([{ id: k }]); }
  if (q.includes("SELECT id FROM forum_threads")) return Promise.resolve(threadId ? [{ id: threadId }] : []);
  if (q.includes("INSERT INTO forum_threads")) { threadId = 7; return Promise.resolve([{ id: 7 }]); }
  return Promise.resolve([]);
};
const at = new Date("2026-12-18T17:30:00Z");
const r1 = await publishChangelog(sql, at, text);
const r2 = await publishChangelog(sql, at, text);
check("publishes once per day", r1.ok && r1.threadId === 7 && !r2.ok && r2.reason === "done");
check("thread created once, post added", calls.filter((q) => q.includes("INSERT INTO forum_threads")).length === 1 && calls.filter((q) => q.includes("INSERT INTO forum_posts")).length === 1);
const r3 = await publishChangelog(sql, new Date("2026-12-20T18:00:00Z"), text);
check("skips day without notes", !r3.ok && r3.reason === "nothing");
if (fails) { console.error(fails + " failed"); process.exit(1); }
console.log("all ok");
