// Ежедневная тема «Обновления игры» на форуме.
// Записи лежат в content/changelog.md разделами «## ГГГГ-ММ-ДД». В 19:00 по Иерусалиму сервер
// публикует раздел текущего дня в закреплённой теме раздела «Новости и анонсы» от имени героя администратора.
import fs from "node:fs";
import { jerusalemParts } from "./world-boss.js";

export const CHANGELOG = { file: new URL("../content/changelog.md", import.meta.url), title: "Обновления игры", category: "news", hour: 19 };
const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

export function parseChangelog(text) {
  const out = {};
  let day = null;
  for (const line of String(text || "").replace(/\r/g, "").split("\n")) {
    const m = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(line);
    if (m) { day = m[1]; out[day] = []; continue; }
    if (day && line.trim()) out[day].push(line.trim());
  }
  return out;
}

export function formatDay(day, lines) {
  const [, mo, d] = day.split("-").map(Number);
  const items = lines.map((l) => (/^[-*•]\s*/.test(l) ? "• " + l.replace(/^[-*•]\s*/, "") : l));
  return (`Обновления за ${d} ${MONTHS[mo - 1]}:\n\n` + items.join("\n")).slice(0, 3900);
}

// пора ли публиковать: 19:00 и позже по Иерусалиму; возвращает дату дня
export function dueDay(now = new Date()) {
  const p = jerusalemParts(now);
  return Number(p.hour) >= CHANGELOG.hour ? `${p.year}-${p.month}-${p.day}` : null;
}

export async function publishChangelog(sql, now = new Date(), text) {
  const day = dueDay(now);
  if (!day) return { ok: false, reason: "not_yet" };
  const src = text != null ? text : (fs.existsSync(CHANGELOG.file) ? fs.readFileSync(CHANGELOG.file, "utf8") : "");
  const lines = parseChangelog(src)[day];
  if (!lines || !lines.length) return { ok: false, reason: "nothing" };
  const admin = await sql`
    SELECT p.id, p.name, p.class_id FROM players p JOIN users u ON u.id = p.user_id
    WHERE u.role = 'admin' AND p.banned_at IS NULL ORDER BY p.updated_at DESC LIMIT 1`;
  if (!admin.length) return { ok: false, reason: "no_admin" };
  // отметка «день опубликован» ставится до записи: две машины не напишут дважды
  const claim = await sql`INSERT INTO app_migrations (id) VALUES (${"changelog:" + day}) ON CONFLICT DO NOTHING RETURNING id`;
  if (!claim.length) return { ok: false, reason: "done" };
  const a = admin[0];
  const body = formatDay(day, lines);
  let th = await sql`SELECT id FROM forum_threads WHERE category = ${CHANGELOG.category} AND title = ${CHANGELOG.title} AND hidden = FALSE ORDER BY id LIMIT 1`;
  let threadId;
  if (!th.length) {
    th = await sql`INSERT INTO forum_threads (category, title, player_id, player_name, class_id, pinned) VALUES (${CHANGELOG.category}, ${CHANGELOG.title}, ${a.id}, ${a.name}, ${a.class_id || null}, TRUE) RETURNING id`;
  }
  threadId = Number(th[0].id);
  await sql`INSERT INTO forum_posts (thread_id, player_id, player_name, class_id, body) VALUES (${threadId}, ${a.id}, ${a.name}, ${a.class_id || null}, ${body})`;
  await sql`UPDATE forum_threads SET posts = posts + 1, last_post_at = NOW() WHERE id = ${threadId}`;
  return { ok: true, day, threadId };
}

export function startChangelogJob(sql) {
  const tick = () => publishChangelog(sql).then((r) => { if (r.ok) console.log("Форум: опубликованы обновления за", r.day); }).catch((e) => console.error("changelog", e));
  setTimeout(tick, 20_000);
  return setInterval(tick, 5 * 60_000);
}
