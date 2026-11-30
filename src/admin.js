import { randomUUID } from "crypto";
import { getSessionUser, BAN_MESSAGE } from "./auth.js";

const ADMIN_LIMIT = 60;
const ADMIN_WINDOW_MS = 60_000;
const adminHits = new Map();

export const ITEM_CATALOG = [
  { id: "minor_divine_shard", name: "Малый Божественный Осколок", type: "consumable" },
  { id: "minor_shard", name: "Осколок Энергии", type: "consumable" },
  { id: "health_potion", name: "Зелье Жизни", type: "consumable" },
  { id: "cog_blade", name: "Клинок Шестерни", type: "weapon" },
  { id: "choir_mail", name: "Панцирь Хора", type: "armor" },
  { id: "spark_lens", name: "Линза Искры", type: "trinket" },
  { id: "spark_helm", name: "Шлем Искры", type: "armor" },
  { id: "brass_shoulders", name: "Наплечники Латуни", type: "armor" },
  { id: "gear_gloves", name: "Перчатки Зацепки", type: "armor" },
  { id: "choir_belt", name: "Пояс Резонанса", type: "armor" },
  { id: "wraith_greaves", name: "Поножи Призрака", type: "armor" },
  { id: "echo_boots", name: "Сапоги Эха", type: "armor" },
  { id: "cog_guard", name: "Щит Шестерни", type: "armor" },
];

export const CLASS_NAMES = {
  guardian: "Страж Эона",
  void_herald: "Вестник Пустоты",
  dawn_blade: "Клинок Рассвета",
  star_priest: "Жрец Звёзд",
  ether_shadow: "Тень Эфира",
};

const ITEM_IDS = new Set(ITEM_CATALOG.map((item) => item.id));
const SECRET_KEYS = new Set([
  "password",
  "password_hash",
  "password_salt",
  "token",
  "token_hash",
  "session",
  "secret",
]);

export function cleanHeroName(name) {
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 20) return null;
  if (!/^[\p{L}\p{N} _.'’-]+$/u.test(trimmed)) return null;
  return trimmed;
}

export function isAdminRole(role) {
  return role === "admin";
}

export function allowAdminAttempt(ip) {
  const now = Date.now();
  const recent = (adminHits.get(ip) || []).filter((t) => now - t < ADMIN_WINDOW_MS);
  if (recent.length >= ADMIN_LIMIT) {
    adminHits.set(ip, recent);
    return false;
  }
  recent.push(now);
  adminHits.set(ip, recent);
  if (adminHits.size > 5000) {
    for (const [key, times] of adminHits) {
      if (!times.some((t) => now - t < ADMIN_WINDOW_MS)) adminHits.delete(key);
    }
  }
  return true;
}

export function sanitizeAudit(value, depth = 0) {
  if (value == null) return value;
  if (depth > 6) return null;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitizeAudit(v, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (SECRET_KEYS.has(key) || /password|token|secret|hash|salt/i.test(key)) continue;
      out[key] = sanitizeAudit(val, depth + 1);
    }
    return out;
  }
  if (typeof value === "string") return value.slice(0, 2000);
  if (typeof value === "number" || typeof value === "boolean") return value;
  return String(value).slice(0, 200);
}

export async function requireAdmin(sql, presented, deps = {}) {
  const getSession = deps.getSessionUser || getSessionUser;
  if (!presented) return { status: 401, error: "Unauthorized" };
  const session = await getSession(sql, presented);
  if (!session) return { status: 401, error: "Unauthorized" };
  if (session.bannedAt) return { status: 403, error: BAN_MESSAGE };
  if (!isAdminRole(session.role)) return { status: 403, error: "Forbidden" };
  return { admin: session };
}

export async function accessIsBanned(sql, { session = null, playerRow = null } = {}) {
  if (session?.bannedAt) return true;
  if (playerRow?.banned_at) return true;
  const userId = session?.userId || playerRow?.user_id || null;
  if (!userId) return false;
  if (session?.userId === userId && Object.prototype.hasOwnProperty.call(session, "bannedAt")) {
    return Boolean(session.bannedAt);
  }
  const rows = await sql`SELECT banned_at FROM users WHERE id = ${userId}`;
  return Boolean(rows[0]?.banned_at);
}

export async function initAdminTables(sql) {
  await sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ`;
  await sql`
    CREATE TABLE IF NOT EXISTS admin_actions (
      id UUID PRIMARY KEY,
      admin_user_id UUID,
      admin_login TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT,
      payload JSONB,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS admin_actions_created_at ON admin_actions (created_at DESC)`;
  await sql`
    CREATE TABLE IF NOT EXISTS announcements (
      id UUID PRIMARY KEY,
      body TEXT NOT NULL,
      created_by UUID,
      created_login TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS announcements_created_at ON announcements (created_at DESC)`;
}

async function audit(sql, admin, action, target, payload) {
  await sql`
    INSERT INTO admin_actions (id, admin_user_id, admin_login, action, target, payload)
    VALUES (
      ${randomUUID()},
      ${admin.userId},
      ${admin.login || "admin"},
      ${action},
      ${target || null},
      ${sanitizeAudit(payload)}
    )
  `;
}

function asInt(value, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) && !(typeof value === "string" && /^-?\d+$/.test(value.trim()) && Number.isInteger(Number(value)))) {
    if (typeof value === "number" && Number.isFinite(value) && Math.floor(value) === value) {
      /* ok */
    } else {
      return null;
    }
  }
  const i = Math.trunc(n);
  if (i < min || i > max) return null;
  return i;
}

function actOf(data) {
  const flags = (data && data.flags) || {};
  if (flags.act3Done) return 3;
  if (flags.act2Done) return 2;
  if (flags.act1Done) return 1;
  return 0;
}

function playerLevel(data, fallback = 1) {
  const raw = data?.player?.level;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : fallback;
}

export function publicPlayer(row, { includeSave = false } = {}) {
  if (!row) return null;
  const data = row.data || {};
  const hero = data.player || {};
  const classId = row.class_id || hero.classId || null;
  const out = {
    playerId: row.id,
    userId: row.user_id || null,
    login: row.login || null,
    role: row.role === "admin" ? "admin" : row.login ? "player" : null,
    name: row.name || hero.name || null,
    classId,
    className: (classId && CLASS_NAMES[classId]) || classId,
    level: playerLevel(data, 1),
    experience: Number.isFinite(Number(hero.experience)) ? Math.trunc(Number(hero.experience)) : 0,
    rank: hero.rank || "Искра",
    act: actOf(data),
    etherit: Number.isFinite(Number(data.etherit)) ? Math.trunc(Number(data.etherit)) : 0,
    gold: Number.isFinite(Number(data.gold)) ? Math.trunc(Number(data.gold)) : 0,
    location: data.currentLocation || null,
    lastSeen: row.updated_at || null,
    banned: Boolean(row.banned_at || row.user_banned_at),
    bannedAt: row.banned_at || row.user_banned_at || null,
  };
  if (includeSave) {
    out.inventory = data.inventory && typeof data.inventory === "object" ? data.inventory : {};
    out.quests = data.quests && typeof data.quests === "object" ? sanitizeAudit(data.quests) : {};
    out.flags = data.flags && typeof data.flags === "object" ? sanitizeAudit(data.flags) : {};
    out.startedAt = data.startedAt || null;
    out.playTimeMs = Number.isFinite(Number(data.playTimeMs)) ? Math.trunc(Number(data.playTimeMs)) : 0;
  }
  return out;
}

function cloneData(row) {
  const data = JSON.parse(JSON.stringify(row.data || {}));
  if (!data.player || typeof data.player !== "object") data.player = {};
  if (!data.inventory || typeof data.inventory !== "object") data.inventory = {};
  if (!data.flags || typeof data.flags !== "object") data.flags = {};
  return data;
}

function bump(data, playerId) {
  const updatedAt = new Date().toISOString();
  data.updatedAt = updatedAt;
  data.playerId = playerId;
  return updatedAt;
}

async function writeSave(sql, row, data, name) {
  const updatedAt = bump(data, row.id);
  const heroName = name || data.player?.name || row.name;
  await sql`
    UPDATE players
    SET data = ${data},
        name = ${heroName},
        updated_at = ${updatedAt}
    WHERE id = ${row.id}
  `;
  return { data, updatedAt, name: heroName };
}

async function loadPlayerRow(sql, playerId) {
  const rows = await sql`
    SELECT
      p.id, p.name, p.class_id, p.data, p.updated_at, p.user_id, p.banned_at,
      u.login, u.role, u.banned_at AS user_banned_at
    FROM players p
    LEFT JOIN users u ON u.id = p.user_id
    WHERE p.id = ${playerId}
  `;
  return rows[0] || null;
}

async function loadUserOnly(sql, userId) {
  const rows = await sql`
    SELECT id, login, role, banned_at, created_at
    FROM users
    WHERE id = ${userId}
  `;
  if (!rows.length) return null;
  const u = rows[0];
  return {
    userOnly: true,
    userId: u.id,
    login: u.login,
    role: u.role === "admin" ? "admin" : "player",
    name: null,
    classId: null,
    className: null,
    level: null,
    experience: null,
    rank: null,
    act: null,
    etherit: null,
    gold: null,
    lastSeen: null,
    banned: Boolean(u.banned_at),
    bannedAt: u.banned_at || null,
    createdAt: u.created_at,
    playerId: null,
  };
}

function escapeLike(query) {
  return query.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

async function listPlayers(sql, { q, page, limit }) {
  const offset = (page - 1) * limit;
  let total;
  let rows;
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    const countRows = await sql`
      SELECT COUNT(*)::int AS n
      FROM players p
      LEFT JOIN users u ON u.id = p.user_id
      WHERE p.name ILIKE ${pattern} ESCAPE '\\'
         OR COALESCE(u.login, '') ILIKE ${pattern} ESCAPE '\\'
         OR p.id::text ILIKE ${pattern} ESCAPE '\\'
         OR COALESCE(u.id::text, '') ILIKE ${pattern} ESCAPE '\\'
    `;
    total = countRows[0]?.n || 0;
    rows = await sql`
      SELECT
        p.id, p.name, p.class_id, p.data, p.updated_at, p.user_id, p.banned_at,
        u.login, u.role, u.banned_at AS user_banned_at
      FROM players p
      LEFT JOIN users u ON u.id = p.user_id
      WHERE p.name ILIKE ${pattern} ESCAPE '\\'
         OR COALESCE(u.login, '') ILIKE ${pattern} ESCAPE '\\'
         OR p.id::text ILIKE ${pattern} ESCAPE '\\'
         OR COALESCE(u.id::text, '') ILIKE ${pattern} ESCAPE '\\'
      ORDER BY p.updated_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;
    if (page === 1) {
      const orphans = await sql`
        SELECT u.id, u.login, u.role, u.banned_at, u.created_at
        FROM users u
        LEFT JOIN players p ON p.user_id = u.id
        WHERE p.id IS NULL
          AND (
            u.login ILIKE ${pattern} ESCAPE '\\'
            OR u.id::text ILIKE ${pattern} ESCAPE '\\'
          )
        ORDER BY u.created_at DESC
        LIMIT 20
      `;
      const extra = orphans.map((u) => ({
        userOnly: true,
        userId: u.id,
        login: u.login,
        role: u.role === "admin" ? "admin" : "player",
        name: null,
        classId: null,
        className: null,
        level: null,
        experience: null,
        rank: null,
        act: null,
        etherit: null,
        gold: null,
        lastSeen: u.created_at,
        banned: Boolean(u.banned_at),
        bannedAt: u.banned_at || null,
        playerId: null,
      }));
      return {
        total: total + extra.length,
        page,
        limit,
        pages: Math.max(1, Math.ceil((total + extra.length) / limit)),
        players: [...extra, ...rows.map((row) => publicPlayer(row))],
      };
    }
  } else {
    const countRows = await sql`SELECT COUNT(*)::int AS n FROM players`;
    total = countRows[0]?.n || 0;
    rows = await sql`
      SELECT
        p.id, p.name, p.class_id, p.data, p.updated_at, p.user_id, p.banned_at,
        u.login, u.role, u.banned_at AS user_banned_at
      FROM players p
      LEFT JOIN users u ON u.id = p.user_id
      ORDER BY p.updated_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;
    if (page === 1) {
      const orphans = await sql`
        SELECT u.id, u.login, u.role, u.banned_at, u.created_at
        FROM users u
        LEFT JOIN players p ON p.user_id = u.id
        WHERE p.id IS NULL
        ORDER BY u.created_at DESC
        LIMIT 20
      `;
      const extra = orphans.map((u) => ({
        userOnly: true,
        userId: u.id,
        login: u.login,
        role: u.role === "admin" ? "admin" : "player",
        name: null,
        classId: null,
        className: null,
        level: null,
        experience: null,
        rank: null,
        act: null,
        etherit: null,
        gold: null,
        lastSeen: u.created_at,
        banned: Boolean(u.banned_at),
        bannedAt: u.banned_at || null,
        playerId: null,
      }));
      return {
        total: total + extra.length,
        page,
        limit,
        pages: Math.max(1, Math.ceil((total + extra.length) / limit)),
        players: [...extra, ...rows.map((row) => publicPlayer(row))],
      };
    }
  }
  return {
    total,
    page,
    limit,
    pages: Math.max(1, Math.ceil(total / limit)),
    players: rows.map((row) => publicPlayer(row)),
  };
}

async function dashboard(sql) {
  const stats = await sql`
    SELECT
      (SELECT COUNT(*)::int FROM users) AS users,
      (SELECT COUNT(*)::int FROM players) AS players,
      (SELECT COUNT(*)::int FROM players WHERE user_id IS NULL) AS guests,
      (SELECT COUNT(*)::int FROM players WHERE user_id IS NOT NULL) AS registered,
      (SELECT COUNT(*)::int FROM users WHERE created_at >= date_trunc('day', NOW())) AS registrations_today,
      (SELECT COUNT(*)::int FROM users WHERE created_at >= NOW() - INTERVAL '7 days') AS registrations_7d,
      (SELECT COUNT(*)::int FROM players WHERE updated_at >= NOW() - INTERVAL '24 hours') AS active_24h
  `;
  const top = await sql`
    SELECT
      p.id, p.name, p.class_id, p.data, p.updated_at, p.user_id, p.banned_at,
      u.login, u.role, u.banned_at AS user_banned_at,
      COALESCE((p.data->'player'->>'level')::int, 1) AS level
    FROM players p
    LEFT JOIN users u ON u.id = p.user_id
    ORDER BY COALESCE((p.data->'player'->>'level')::int, 1) DESC, p.updated_at DESC
    LIMIT 10
  `;
  const row = stats[0] || {};
  return {
    users: row.users || 0,
    players: row.players || 0,
    guests: row.guests || 0,
    registered: row.registered || 0,
    registrationsToday: row.registrations_today || 0,
    registrations7d: row.registrations_7d || 0,
    active24h: row.active_24h || 0,
    topLevels: top.map((item) => publicPlayer(item)),
  };
}

function isUuid(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function setBanned(sql, { playerRow = null, userId = null, banned }) {
  const when = banned ? new Date().toISOString() : null;
  if (playerRow) {
    await sql`UPDATE players SET banned_at = ${when} WHERE id = ${playerRow.id}`;
    userId = userId || playerRow.user_id;
  }
  if (userId) {
    await sql`UPDATE users SET banned_at = ${when} WHERE id = ${userId}`;
    if (banned) await sql`DELETE FROM sessions WHERE user_id = ${userId}`;
  }
}

async function insertAudit(sql, ctx, admin, action, target, payload) {
  try {
    await audit(sql, admin, action, target, payload);
  } catch (err) {
    console.error("admin audit", err);
  }
}

export async function handlePublicAnnouncements(req, res, ctx) {
  const { method, reqPath, sql, send } = ctx;
  if (method === "GET" && reqPath === "/api/announcements") {
    const rows = await sql`
      SELECT body, created_at FROM announcements ORDER BY created_at DESC LIMIT 1
    `;
    return send(req, res, 200, {
      message: rows[0]?.body || null,
      createdAt: rows[0]?.created_at || null,
    });
  }
  return false;
}

export async function handleAdmin(req, res, ctx) {
  const { method, reqPath, sql, send, readBody, bearerToken, clientIp, url } = ctx;
  if (!reqPath.startsWith("/api/admin")) return false;

  if (!allowAdminAttempt(clientIp(req))) {
    return send(req, res, 429, { error: "Too many requests" });
  }

  const gate = await requireAdmin(sql, bearerToken(req));
  if (gate.status) return send(req, res, gate.status, { error: gate.error });
  const admin = gate.admin;
  const rest = reqPath.slice("/api/admin".length) || "/";

  if (method === "GET" && (rest === "/" || rest === "/me")) {
    return send(req, res, 200, { ok: true, login: admin.login, role: "admin", userId: admin.userId });
  }

  if (method === "GET" && rest === "/dashboard") {
    return send(req, res, 200, await dashboard(sql));
  }

  if (method === "GET" && rest === "/catalog") {
    return send(req, res, 200, { items: ITEM_CATALOG, classes: CLASS_NAMES });
  }

  if (method === "GET" && rest === "/players") {
    const q = String(url.searchParams.get("q") || "").trim().slice(0, 80);
    const page = Math.max(1, Number(url.searchParams.get("page") || 1) || 1);
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") || 20) || 20));
    return send(req, res, 200, await listPlayers(sql, { q, page, limit }));
  }

  if (method === "GET" && rest === "/log") {
    const rows = await sql`
      SELECT id, admin_login, action, target, payload, created_at
      FROM admin_actions
      ORDER BY created_at DESC
      LIMIT 100
    `;
    return send(req, res, 200, {
      actions: rows.map((row) => ({
        id: row.id,
        adminLogin: row.admin_login,
        action: row.action,
        target: row.target,
        payload: sanitizeAudit(row.payload),
        createdAt: row.created_at,
      })),
    });
  }

  if (method === "GET" && rest === "/announcements") {
    const rows = await sql`
      SELECT id, body, created_login, created_at
      FROM announcements
      ORDER BY created_at DESC
      LIMIT 50
    `;
    return send(req, res, 200, {
      announcements: rows.map((row) => ({
        id: row.id,
        body: row.body,
        createdLogin: row.created_login,
        createdAt: row.created_at,
      })),
    });
  }

  if (method === "POST" && rest === "/announcements") {
    const body = await readBody(req);
    const text = typeof body.body === "string" ? body.body.trim() : "";
    if (!text || text.length > 500) return send(req, res, 400, { error: "Текст объявления: 1–500 символов" });
    const id = randomUUID();
    await sql`
      INSERT INTO announcements (id, body, created_by, created_login)
      VALUES (${id}, ${text}, ${admin.userId}, ${admin.login})
    `;
    await insertAudit(sql, ctx, admin, "announcement.create", id, { body: text });
    return send(req, res, 200, { success: true, id });
  }

  const announceDel = rest.match(/^\/announcements\/([0-9a-f-]+)$/i);
  if (method === "DELETE" && announceDel && isUuid(announceDel[1])) {
    const id = announceDel[1];
    const deleted = await sql`DELETE FROM announcements WHERE id = ${id} RETURNING id`;
    if (!deleted.length) return send(req, res, 404, { error: "Not found" });
    await insertAudit(sql, ctx, admin, "announcement.delete", id, {});
    return send(req, res, 200, { success: true });
  }

  const playerGet = rest.match(/^\/players\/([0-9a-f-]+)$/i);
  if (method === "GET" && playerGet && isUuid(playerGet[1])) {
    const row = await loadPlayerRow(sql, playerGet[1]);
    if (row) return send(req, res, 200, { player: publicPlayer(row, { includeSave: true }) });
    const user = await loadUserOnly(sql, playerGet[1]);
    if (user) return send(req, res, 200, { player: user });
    return send(req, res, 404, { error: "Not found" });
  }

  const playerAction = rest.match(/^\/players\/([0-9a-f-]+)\/(edit|grant-item|reset-quests|ban|delete)$/i);
  if (!playerAction || !isUuid(playerAction[1])) {
    return send(req, res, 404, { error: "Not found" });
  }
  if (method !== "POST") return send(req, res, 405, { error: "Method not allowed" });

  const playerId = playerAction[1];
  const action = playerAction[2];
  let row = await loadPlayerRow(sql, playerId);
  const userOnly = row ? null : await loadUserOnly(sql, playerId);
  if (!row && !userOnly) return send(req, res, 404, { error: "Not found" });

  if (action === "edit") {
    if (!row) return send(req, res, 400, { error: "У этого аккаунта ещё нет героя" });
    const body = await readBody(req);
    const data = cloneData(row);
    const changes = {};
    if (body.level !== undefined) {
      const level = asInt(body.level, 1, 999);
      if (level == null) return send(req, res, 400, { error: "Некорректный уровень" });
      data.player.level = level;
      changes.level = level;
    }
    if (body.experience !== undefined || body.xp !== undefined) {
      const xp = asInt(body.experience ?? body.xp, 0, 10_000_000);
      if (xp == null) return send(req, res, 400, { error: "Некорректный опыт" });
      data.player.experience = xp;
      changes.experience = xp;
    }
    if (body.etherit !== undefined) {
      const etherit = asInt(body.etherit, 0, 10_000_000);
      if (etherit == null) return send(req, res, 400, { error: "Некорректный Эфирит" });
      data.etherit = etherit;
      changes.etherit = etherit;
    }
    if (body.gold !== undefined) {
      const gold = asInt(body.gold, 0, 10_000_000);
      if (gold == null) return send(req, res, 400, { error: "Некорректное золото" });
      data.gold = gold;
      changes.gold = gold;
    }
    let heroName = data.player.name || row.name;
    if (body.heroName !== undefined || body.name !== undefined) {
      const cleaned = cleanHeroName(body.heroName ?? body.name);
      if (!cleaned) return send(req, res, 400, { error: "Некорректное имя героя" });
      data.player.name = cleaned;
      heroName = cleaned;
      changes.heroName = cleaned;
    }
    if (!Object.keys(changes).length) return send(req, res, 400, { error: "Нет изменений" });
    const saved = await writeSave(sql, row, data, heroName);
    await insertAudit(sql, ctx, admin, "player.edit", row.id, changes);
    const fresh = await loadPlayerRow(sql, row.id);
    return send(req, res, 200, { success: true, updatedAt: saved.updatedAt, player: publicPlayer(fresh, { includeSave: true }) });
  }

  if (action === "grant-item") {
    if (!row) return send(req, res, 400, { error: "У этого аккаунта ещё нет героя" });
    const body = await readBody(req);
    const itemId = typeof body.itemId === "string" ? body.itemId : "";
    if (!ITEM_IDS.has(itemId)) return send(req, res, 400, { error: "Неизвестный предмет" });
    const count = body.count === undefined ? 1 : asInt(body.count, 1, 99);
    if (count == null) return send(req, res, 400, { error: "Некорректное количество" });
    const data = cloneData(row);
    data.inventory[itemId] = (Number(data.inventory[itemId]) || 0) + count;
    const saved = await writeSave(sql, row, data);
    await insertAudit(sql, ctx, admin, "player.grant_item", row.id, { itemId, count });
    const fresh = await loadPlayerRow(sql, row.id);
    return send(req, res, 200, { success: true, updatedAt: saved.updatedAt, player: publicPlayer(fresh, { includeSave: true }) });
  }

  if (action === "reset-quests") {
    if (!row) return send(req, res, 400, { error: "У этого аккаунта ещё нет героя" });
    const data = cloneData(row);
    const previous = Object.keys(data.quests || {});
    data.quests = {
      first_awakening: { id: "first_awakening", currentStage: 0, completed: false },
    };
    const flags = { ...(data.flags || {}) };
    delete flags.act1Done;
    delete flags.act2Done;
    delete flags.act3Done;
    data.flags = flags;
    const saved = await writeSave(sql, row, data);
    await insertAudit(sql, ctx, admin, "player.reset_quests", row.id, { previous });
    const fresh = await loadPlayerRow(sql, row.id);
    return send(req, res, 200, { success: true, updatedAt: saved.updatedAt, player: publicPlayer(fresh, { includeSave: true }) });
  }

  if (action === "ban") {
    const body = await readBody(req);
    const banned = body.banned !== false && body.banned !== "false";
    const userId = row?.user_id || userOnly?.userId || null;
    await setBanned(sql, { playerRow: row, userId, banned });
    const target = row?.id || userId;
    await insertAudit(sql, ctx, admin, banned ? "player.ban" : "player.unban", target, { banned, userId });
    if (row) {
      const fresh = await loadPlayerRow(sql, row.id);
      return send(req, res, 200, { success: true, player: publicPlayer(fresh, { includeSave: true }) });
    }
    return send(req, res, 200, { success: true, player: await loadUserOnly(sql, userId) });
  }

  if (action === "delete") {
    if (!row) return send(req, res, 400, { error: "У этого аккаунта ещё нет героя" });
    const snapshot = publicPlayer(row);
    await sql`DELETE FROM players WHERE id = ${row.id}`;
    await insertAudit(sql, ctx, admin, "player.delete", row.id, {
      name: snapshot.name,
      login: snapshot.login,
      classId: snapshot.classId,
      level: snapshot.level,
    });
    return send(req, res, 200, { success: true });
  }

  return send(req, res, 404, { error: "Not found" });
}
