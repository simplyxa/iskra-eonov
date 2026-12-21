#!/usr/bin/env node
// Бета-канал игры.
//   public/index.html — то, что видят игроки (/game)
//   public/beta.html  — новая версия только для админа (/beta)
//   content/changelog-next.md — записи для форума о том, что пока в бете
//
// node scripts/channel.mjs dev      — перед новой работой: если бета есть, взять её за основу в index.html
// node scripts/channel.mjs beta     — отправить текущий index.html в бету, а index.html вернуть как в main
// node scripts/channel.mjs release  — выпустить бету всем: beta.html → index.html, записи → changelog.md
// node scripts/channel.mjs status   — что сейчас в бете
import fs from "node:fs";
import { execSync } from "node:child_process";

const root = new URL("..", import.meta.url).pathname;
const live = root + "public/index.html";
const beta = root + "public/beta.html";
const next = root + "content/changelog-next.md";
const log = root + "content/changelog.md";

function sh(cmd) { return execSync(cmd, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }); }

// дата для записи: по Иерусалиму, после 19:00 — уже завтрашний выпуск
function releaseDay(now = new Date()) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  let d = new Date(Date.UTC(+p.year, +p.month - 1, +p.day));
  if (+p.hour >= 19) d = new Date(d.getTime() + 86400000);
  return d.toISOString().slice(0, 10);
}

export function addToChangelog(text, day, lines) {
  if (!lines.length) return text;
  const head = "## " + day;
  const block = lines.join("\n") + "\n";
  if (text.includes(head + "\n\n")) return text.replace(head + "\n\n", head + "\n\n" + block);
  const i = text.search(/^## \d{4}-\d{2}-\d{2}/m);
  const section = head + "\n\n" + block + "\n";
  return i < 0 ? text + "\n" + section : text.slice(0, i) + section + text.slice(i);
}

const isCli = import.meta.url === "file://" + process.argv[1];
const cmd = isCli ? (process.argv[2] || "status") : null;
if (!cmd) {
  // импорт из тестов
} else if (cmd === "status") {
  const lines = fs.existsSync(next) ? fs.readFileSync(next, "utf8").split("\n").filter((l) => l.startsWith("- ")) : [];
  console.log(fs.existsSync(beta) ? "В бете есть новая версия." : "Беты нет: /beta показывает обычную игру.");
  lines.forEach((l) => console.log("  " + l));
} else if (cmd === "dev") {
  if (fs.existsSync(beta)) { fs.copyFileSync(beta, live); console.log("index.html = beta.html (работаем поверх беты)"); }
  else console.log("Беты нет, работаем от index.html");
} else if (cmd === "beta") {
  fs.copyFileSync(live, beta);
  const liveHtml = sh("git show main:public/index.html");
  fs.writeFileSync(live, liveHtml);
  console.log("beta.html обновлён, index.html возвращён к версии из main");
} else if (cmd === "release") {
  if (fs.existsSync(beta)) { fs.copyFileSync(beta, live); fs.unlinkSync(beta); }
  const lines = fs.existsSync(next) ? fs.readFileSync(next, "utf8").split("\n").filter((l) => l.startsWith("- ")) : [];
  if (lines.length) {
    const day = releaseDay();
    fs.writeFileSync(log, addToChangelog(fs.readFileSync(log, "utf8"), day, lines));
    fs.writeFileSync(next, "# Записи для форума о том, что сейчас в бете (переносятся в changelog.md при выпуске)\n");
    console.log("Записи перенесены в changelog.md за " + day);
  }
  console.log("Бета выпущена для всех");
} else {
  console.error("Неизвестная команда: " + cmd);
  process.exit(1);
}
