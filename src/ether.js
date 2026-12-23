// Кошелёк Эфирита. Остаток хранит сервер, а не телефон.
// Игра присылает вместе с сохранением список операций: «потратил 12 на заточку», «забрал дар дня 7».
// Траты списываются, начисления сервер сверяет с правилами: каждое — один раз и не больше положенного.
// Награды мирового босса, рейда и арены сервер начисляет сам.
import { jerusalemDay } from "./world-boss.js";

export const QUEST_ETHER = { first_awakening: 3, act1: 5, act2: 8, act3: 15 };
export const GIFT_ETHER = { 6: 10, 13: 15, 27: 30 };
// боевой пропуск: номер уровня с нуля → Эфирит; золотую дорожку сервер платит только купившим
export const PASS_ETHER = { 9: 15, 19: 20, 29: 25, 39: 30 };
export const PASS_GOLD_ETHER = { 0: 50, 9: 50, 19: 60, 29: 70, 39: 80 };
// выше этого уровня к этому времени не подняться: 2 уровня в день и 3 в неделю, с запасом на смену суток
export function passMaxLevel(msFromStart) {
  const d = Math.floor(Math.max(0, msFromStart) / 86400_000);
  return 2 * (d + 2) + 3 * (Math.floor(d / 7) + 2);
}
export const ETHER = { maxOps: 400, dayBackMs: 7 * 86400_000, giftRepeatMs: 25 * 86400_000, giftGapMs: 5 * 86400_000, spendMax: 5000, enrollSlack: 50, overspendFlag: 20 };

const DAY = 86400_000;
const dayMs = (d) => Date.parse(d + "T12:00:00Z");

export async function initEtherTables(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS ether_wallet (
      player_id UUID PRIMARY KEY,
      balance BIGINT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS ether_ledger (
      id BIGSERIAL PRIMARY KEY,
      player_id UUID NOT NULL,
      op_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      amount INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (player_id, op_id)
    )`;
}

// операции из сохранения: только правильный вид, без повторов
export function cleanOps(raw) {
  const out = [];
  const seen = new Set();
  for (const o of (Array.isArray(raw) ? raw : []).slice(0, ETHER.maxOps)) {
    if (!o || typeof o !== "object") continue;
    const id = String(o.i || "");
    const n = Math.trunc(Number(o.n));
    if (!/^[\w:.-]{3,80}$/.test(id) || !Number.isFinite(n) || n === 0 || seen.has(id)) continue;
    seen.add(id);
    out.push({ i: id, n });
  }
  return out;
}

// Сколько начислить за операцию: число или null, если так нельзя.
// ctx: { now, giftX2, seasons: [{id, starts, ends}], gifts: [{idx, at}] }
export function judge(op, ctx) {
  const now = ctx.now;
  const p = op.i.split(":");
  if (p[0] === "s") return op.n < 0 && op.n >= -ETHER.spendMax ? op.n : null;
  if (op.n <= 0) return null;
  if (p[0] === "quest" && p.length === 2) return Object.hasOwn(QUEST_ETHER, p[1]) ? QUEST_ETHER[p[1]] : null;
  if (p[0] === "daily" || p[0] === "streak") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p[1] || "")) return null;
    const at = dayMs(p[1]), today = dayMs(jerusalemDay(new Date(now)));
    if (!(at <= today && at >= today - ETHER.dayBackMs)) return null;
    if (p[0] === "daily") return p.length === 3 && /^t[1-4]$/.test(p[2]) ? 1 : null;
    return p.length === 2 ? Math.min(3, op.n) : null;
  }
  if (p[0] === "gift" && p.length === 3 && /^\d{1,4}$/.test(p[1])) {
    if (!Object.hasOwn(GIFT_ETHER, p[2])) return null;
    const idx = Number(p[2]), base = GIFT_ETHER[idx];
    for (const g of ctx.gifts || []) {
      if (now - g.at < (g.idx === idx ? ETHER.giftRepeatMs : ETHER.giftGapMs)) return null;
    }
    return ctx.giftX2 ? Math.min(op.n, base * 2) : base;
  }
  if ((p[0] === "pass" || p[0] === "passg") && p.length === 3) {
    const lvl = p[2];
    const table = p[0] === "passg" ? PASS_GOLD_ETHER : PASS_ETHER;
    const s = (ctx.seasons || []).find((x) => String(x.id) === p[1]);
    if (!s || !Object.hasOwn(table, lvl) || now < s.starts || now > s.ends + 2 * DAY) return null;
    if (Number(lvl) + 1 > passMaxLevel(now - s.starts)) return null;
    if (p[0] === "passg" && !s.owned) return null;
    return table[lvl];
  }
  return null;
}

// одна атомарная команда: запись в журнал и остаток меняются вместе, повтор операции ничего не меняет
async function commit(sql, playerId, rows) {
  const r = await sql`
    WITH ops AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(op_id TEXT, reason TEXT, amount INT)
    ), ins AS (
      INSERT INTO ether_ledger (player_id, op_id, reason, amount)
      SELECT w.player_id, ops.op_id, ops.reason, ops.amount FROM ops, ether_wallet w WHERE w.player_id = ${playerId}
      ON CONFLICT (player_id, op_id) DO NOTHING
      RETURNING amount
    )
    UPDATE ether_wallet SET balance = GREATEST(0, balance + COALESCE((SELECT SUM(amount) FROM ins), 0))
    WHERE player_id = ${playerId}
    RETURNING balance, COALESCE((SELECT SUM(amount) FROM ins), 0) AS delta`;
  return r[0] ? { balance: Number(r[0].balance), delta: Number(r[0].delta) } : null;
}

export async function walletBalance(sql, playerId) {
  const r = await sql`SELECT balance FROM ether_wallet WHERE player_id = ${playerId}`;
  return r[0] ? Number(r[0].balance) : null;
}

async function openWallet(sql, playerId, balance) {
  const b = Math.max(0, Math.min(1e9, Math.trunc(Number(balance)) || 0));
  await sql`INSERT INTO ether_wallet (player_id, balance) VALUES (${playerId}, ${b}) ON CONFLICT DO NOTHING`;
  await sql`
    INSERT INTO ether_ledger (player_id, op_id, reason, amount) VALUES (${playerId}, 'open', 'open', ${b})
    ON CONFLICT DO NOTHING`;
}

// Сервер сам начислил или списал (босс, рейд, арена, создание Пантеона). Без кошелька — ничего не делает.
export async function etherMove(sql, playerId, opId, reason, amount) {
  const n = Math.trunc(Number(amount) || 0);
  if (!sql || !playerId || !n) return null;
  return commit(sql, playerId, [{ op_id: opId, reason, amount: n }]);
}

// Покупка: списать ровно один раз и только если хватает. Повтор той же покупки денег не берёт.
export async function commitOnce(sql, playerId, opId, reason, amount) {
  const r = await sql`
    WITH pay AS (
      UPDATE ether_wallet SET balance = balance + ${amount}::int
      WHERE player_id = ${playerId} AND balance + ${amount}::int >= 0
        AND NOT EXISTS (SELECT 1 FROM ether_ledger WHERE player_id = ${playerId} AND op_id = ${opId})
      RETURNING player_id, balance
    ), log AS (
      INSERT INTO ether_ledger (player_id, op_id, reason, amount) SELECT player_id, ${opId}, ${reason}, ${amount}::int FROM pay
    )
    SELECT balance FROM pay`;
  if (r.length) return { ok: true, balance: Number(r[0].balance) };
  const done = await sql`SELECT 1 AS ok FROM ether_ledger WHERE player_id = ${playerId} AND op_id = ${opId}`;
  const balance = await walletBalance(sql, playerId);
  return done.length ? { ok: true, balance, repeat: true } : { ok: false, error: balance === null ? "no_wallet" : "no_ether", balance };
}

// администратор задал остаток
export async function setEther(sql, playerId, balance, opId) {
  const now = await walletBalance(sql, playerId);
  if (now === null) return;
  await commit(sql, playerId, [{ op_id: opId, reason: "admin", amount: Math.trunc(balance) - now }]);
}

export async function etherLog(sql, playerId, limit = 60) {
  const rows = await sql`
    SELECT op_id, reason, amount, created_at FROM ether_ledger
    WHERE player_id = ${playerId} ORDER BY id DESC LIMIT ${limit}`;
  return { balance: await walletBalance(sql, playerId), items: rows.map((r) => ({ op: r.op_id, reason: r.reason, amount: Number(r.amount), at: r.created_at })) };
}

// Сохранение пришло. Меняет data.etherit на остаток сервера.
// prev — прошлое сохранение на сервере или null для нового героя.
// strict: старые версии игры (без операций) больше не могут менять остаток.
export async function settleSave(sql, playerId, data, prev, { giftX2 = false, strict = false, now = Date.now() } = {}) {
  const fresh = data.etherV === 1;
  const ops = cleanOps(data.etherOps);
  const given = Array.isArray(data.etherOps) ? data.etherOps.slice(0, ETHER.maxOps).map((o) => String((o && o.i) || "")) : [];
  delete data.etherOps;
  let have = await walletBalance(sql, playerId);
  if (have === null) {
    if (!fresh && !strict) return null; // старая версия игры: пока по-старому
    const stored = prev ? Math.max(0, Number(prev.etherit) || 0) : 0;
    let base = stored;
    if (fresh && prev) {
      const claimed = (Number(data.etherit) || 0) - ops.reduce((s, o) => s + o.n, 0);
      if (claimed >= 0 && claimed <= stored + ETHER.enrollSlack) base = claimed;
    }
    await openWallet(sql, playerId, base);
    have = await walletBalance(sql, playerId);
  }
  if (!fresh || !ops.length) {
    data.etherit = have;
    return { balance: have, ack: given, rejected: [], short: 0 };
  }
  const known = new Set((await sql`
    SELECT op_id FROM ether_ledger WHERE player_id = ${playerId} AND op_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ops.map((o) => o.i))}::jsonb))`).map((r) => r.op_id));
  const todo = ops.filter((o) => !known.has(o.i));
  const ctx = { now, giftX2, seasons: [], gifts: [] };
  if (todo.some((o) => o.i.startsWith("gift:"))) {
    ctx.gifts = (await sql`
      SELECT op_id, created_at FROM ether_ledger
      WHERE player_id = ${playerId} AND reason = 'gift' ORDER BY id DESC LIMIT 6`)
      .map((r) => ({ idx: Number(r.op_id.split(":")[2]), at: new Date(r.created_at).getTime() }));
  }
  if (todo.some((o) => /^passg?:/.test(o.i))) {
    ctx.seasons = (await sql`
      SELECT s.id, s.starts_at, s.ends_at, o.player_id IS NOT NULL AS owned FROM pass_seasons s
      LEFT JOIN pass_owners o ON o.season_id = s.id AND o.player_id = ${playerId}
      ORDER BY s.starts_at DESC LIMIT 5`)
      .map((r) => ({ id: r.id, owned: r.owned === true, starts: new Date(r.starts_at).getTime(), ends: new Date(r.ends_at).getTime() }));
  }
  const rows = [], rejected = [];
  for (const o of todo) {
    const amount = judge(o, ctx);
    const kind = o.i.split(":")[0];
    if (amount === null) { rejected.push(o.i); rows.push({ op_id: o.i, reason: "rejected", amount: 0 }); continue; }
    if (kind === "gift") ctx.gifts.push({ idx: Number(o.i.split(":")[2]), at: now });
    rows.push({ op_id: o.i, reason: kind === "s" ? "spend_" + o.i.split(":")[1] : kind, amount });
  }
  const done = rows.length ? await commit(sql, playerId, rows) : { balance: have, delta: 0 };
  data.etherit = done.balance;
  return { balance: done.balance, ack: given, rejected, short: Math.max(0, -(have + done.delta)) };
}
