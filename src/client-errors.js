// Ошибки JavaScript с устройств игроков: одинаковые склеиваются, счётчик растёт.
import crypto from "node:crypto";

const limits = new Map();
export function allowErrorReport(ip, now = Date.now()) {
  const k = String(ip || "?");
  const cur = limits.get(k);
  if (!cur || now > cur.reset) { limits.set(k, { n: 1, reset: now + 10 * 60_000 }); return true; }
  cur.n += 1;
  if (limits.size > 5000) limits.clear();
  return cur.n <= 30;
}

const cut = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").slice(0, max);

export function cleanReport(body) {
  if (!body || typeof body !== "object") return null;
  const message = cut(body.message, 400).trim();
  if (!message) return null;
  return {
    message,
    stack: cut(body.stack, 2000),
    src: cut(body.src, 200),
    line: Math.max(0, Math.min(1e7, parseInt(body.line, 10) || 0)),
    col: Math.max(0, Math.min(1e7, parseInt(body.col, 10) || 0)),
    version: cut(body.version, 40),
    view: cut(body.view, 40),
    ua: cut(body.ua, 200),
    playerId: /^[0-9a-f-]{36}$/i.test(String(body.playerId || "")) ? String(body.playerId) : null,
  };
}

export function reportSig(r) {
  return crypto.createHash("sha1").update([r.message, r.src, r.line, r.version].join("|")).digest("hex").slice(0, 20);
}

export async function initErrorTable(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS client_errors (
      sig TEXT PRIMARY KEY,
      message TEXT NOT NULL,
      stack TEXT NOT NULL DEFAULT '',
      src TEXT NOT NULL DEFAULT '',
      line INT NOT NULL DEFAULT 0,
      col INT NOT NULL DEFAULT 0,
      version TEXT NOT NULL DEFAULT '',
      view TEXT NOT NULL DEFAULT '',
      ua TEXT NOT NULL DEFAULT '',
      player_id UUID,
      players INT NOT NULL DEFAULT 1,
      count INT NOT NULL DEFAULT 1,
      first_at TIMESTAMPTZ DEFAULT NOW(),
      last_at TIMESTAMPTZ DEFAULT NOW()
    )`;
}

export async function saveReport(sql, r) {
  const sig = reportSig(r);
  await sql`
    INSERT INTO client_errors (sig, message, stack, src, line, col, version, view, ua, player_id)
    VALUES (${sig}, ${r.message}, ${r.stack}, ${r.src}, ${r.line}, ${r.col}, ${r.version}, ${r.view}, ${r.ua}, ${r.playerId})
    ON CONFLICT (sig) DO UPDATE SET count = client_errors.count + 1, last_at = NOW(), view = EXCLUDED.view, ua = EXCLUDED.ua,
      players = client_errors.players + CASE WHEN EXCLUDED.player_id IS DISTINCT FROM client_errors.player_id THEN 1 ELSE 0 END,
      player_id = EXCLUDED.player_id`;
  return sig;
}

export async function listReports(sql) {
  const rows = await sql`SELECT * FROM client_errors ORDER BY last_at DESC LIMIT 100`;
  return rows.map((r) => ({ sig: r.sig, message: r.message, stack: r.stack, src: r.src, line: r.line, col: r.col, version: r.version, view: r.view, ua: r.ua, count: r.count, players: r.players, firstAt: r.first_at, lastAt: r.last_at }));
}

export async function clearReports(sql, sig) {
  if (sig) await sql`DELETE FROM client_errors WHERE sig = ${sig}`;
  else await sql`DELETE FROM client_errors`;
}
