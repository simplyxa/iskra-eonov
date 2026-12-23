import { grantPass, liveSeason, PASS_PRICE } from "./pass.js";
import { etherLog, setEther, walletBalance } from "./ether.js";
import { forgetHero } from "./hero-cleanup.js";
import { listFlags, clearFlags } from "./anticheat.js";
import { listReports, clearReports } from "./client-errors.js";
import { randomUUID } from "crypto";
import { getSessionUser, BAN_MESSAGE } from "./auth.js";
import { sanitizeTalents, resetTalents, talentPointsEarned } from "./talents.js";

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
  { id: "res_ether_dust", name: "Эфирная пыль", type: "resource" },
  { id: "res_crystal_shard", name: "Осколки кристалла", type: "resource" },
  { id: "res_rune_ingot", name: "Рунические слитки", type: "resource" },
  { id: "res_void_thread", name: "Нить пустоты", type: "resource" },
  { id: "res_sky_glass", name: "Небесное стекло", type: "resource" },
  { id: "res_spark_core", name: "Ядро искры", type: "resource" },
  { id: "res_scrap_ether", name: "Обломки эфира", type: "resource" },
];

export const CLASS_NAMES = {
  guardian: "Страж Эона",
  void_herald: "Вестник Пустоты",
  dawn_blade: "Клинок Рассвета",
  star_priest: "Жрец Звёзд",
  ether_shadow: "Тень Эфира",
};

export const EVENT_ICON_KEYS = [
  "ui_event", "ui_promo", "ui_daily", "ui_world_boss", "ui_battles", "ui_hunt",
  "ui_campaign", "ui_arena", "ui_live_arena", "ui_raids", "ui_market", "ui_tavern",
  "ui_social", "ui_chat", "ui_pantheon", "ui_guild",
];

// Игровые эффекты событий: что меняется, пока событие идёт.
// power — проценты прибавки; у «Двойного дара» сила фиксирована.
export const EVENT_EFFECTS = {
  none: { name: "Без эффекта (только объявление)", min: 0, max: 0, def: 0 },
  xp: { name: "Опыт в боях", min: 10, max: 300, def: 100 },
  gold: { name: "Золото в боях", min: 10, max: 300, def: 100 },
  loot: { name: "Шанс редкой добычи", min: 10, max: 200, def: 50 },
  mats: { name: "Ресурсы с охоты", min: 10, max: 300, def: 100 },
  boss: { name: "Урон по мировому боссу", min: 10, max: 100, def: 25 },
  gift: { name: "Двойной Дар Искры", min: 100, max: 100, def: 100 },
};

// Готовые события для админки: одно нажатие заполняет форму
export const EVENT_PRESETS = [
  { id: "eclipse_hour", title: "Час Затмения", body: "Чёрное солнце питает героев: двойной опыт во всех боях.", icon: "ui_event", effect: "xp", power: 100, hours: 2 },
  { id: "gold_rush", title: "Золотая лихорадка", body: "Казна Цитадели щедра: в полтора раза больше золота за победы.", icon: "ui_market", effect: "gold", power: 50, hours: 24 },
  { id: "starfall", title: "Звездопад", body: "С неба падают осколки звёзд: редкая добыча выпадает в полтора раза чаще.", icon: "ui_hunt", effect: "loot", power: 50, hours: 24 },
  { id: "rich_veins", title: "Щедрые недра", body: "Охотничьи угодья полны ресурсов: вдвое больше материалов с охоты.", icon: "ui_hunt", effect: "mats", power: 100, hours: 24 },
  { id: "titan_fury", title: "Ярость Титанов", body: "Объединимся против Титана: +25% урона по мировому боссу.", icon: "ui_world_boss", effect: "boss", power: 25, hours: 24 },
  { id: "double_gift", title: "Двойной Дар", body: "Искра щедра вдвойне: сегодня Дар Искры удваивается.", icon: "ui_daily", effect: "gift", power: 100, hours: 24 },
  { id: "eclipse_weekend", title: "Выходные Затмения", body: "Все выходные: +50% опыта и золота.", icon: "ui_event", effect: "xp", power: 50, hours: 48 },
];

export function parseEventDate(value) {
  if (value == null || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value;
  }
  const s = String(value).trim();
  if (!s) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return undefined;
  return new Date(t);
}

export function validateEventPayload(body = {}) {
  const kind = body.kind === "promo" ? "promo" : body.kind === "event" ? "event" : null;
  if (!kind) return { error: "Тип: event или promo" };
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title || title.length > 80) return { error: "Название: 1–80 символов" };
  const text = typeof body.body === "string" ? body.body.trim() : "";
  if (text.length > 400) return { error: "Текст: до 400 символов" };
  let icon = typeof body.icon === "string" ? body.icon.trim() : "";
  if (icon.endsWith(".webp")) icon = icon.slice(0, -5);
  if (icon && !EVENT_ICON_KEYS.includes(icon)) return { error: "Неизвестная иконка" };
  if (!icon) icon = kind === "promo" ? "ui_promo" : "ui_event";
  const startsAt = parseEventDate(body.startsAt ?? body.starts_at);
  if (startsAt === undefined) return { error: "Некорректная дата начала" };
  const endsAt = parseEventDate(body.endsAt ?? body.ends_at);
  if (endsAt === undefined) return { error: "Некорректная дата окончания" };
  if (startsAt && endsAt && endsAt.getTime() < startsAt.getTime()) {
    return { error: "Окончание раньше начала" };
  }
  const sortRaw = body.sortOrder ?? body.sort_order ?? 0;
  const sortOrder = Number.isInteger(sortRaw) ? sortRaw : (Number.isInteger(Number(sortRaw)) ? Number(sortRaw) : null);
  if (sortOrder == null || sortOrder < -9999 || sortOrder > 9999) return { error: "Некорректный порядок" };
  const active = body.active === undefined ? true : Boolean(body.active);
  const effect = body.effect == null || body.effect === "" ? "none" : String(body.effect);
  const fx = EVENT_EFFECTS[effect];
  if (!fx) return { error: "Неизвестный эффект" };
  if (effect !== "none" && kind !== "event") return { error: "Эффект бывает только у события, не у акции" };
  let power = fx.def;
  if (effect !== "none" && effect !== "gift" && body.power != null && body.power !== "") {
    power = Math.round(Number(body.power));
    if (!Number.isFinite(power) || power < fx.min || power > fx.max) return { error: "Сила эффекта: от " + fx.min + " до " + fx.max + "%" };
  }
  return { event: { kind, title, body: text, icon, startsAt, endsAt, sortOrder, active, effect, power } };
}

// Сумма активных эффектов одного вида (например, урон по боссу) — для сервера, с кэшем на 30 с
const activeEffectsCache = { at: 0, rows: [] };
export function effectPctFrom(rows, effect, now = Date.now()) {
  let pct = 0;
  for (const r of rows || []) {
    const ev = publicEvent(r);
    if (ev && ev.kind === "event" && ev.effect === effect && eventIsLive(ev, now)) pct += ev.power;
  }
  return pct;
}
export async function activeEffectPct(sql, effect) {
  if (!sql) return 0;
  if (Date.now() - activeEffectsCache.at > 30000) {
    activeEffectsCache.rows = await sql`SELECT id, kind, title, body, icon, starts_at, ends_at, active, sort_order, effect, power FROM game_events WHERE active = TRUE AND effect <> 'none'`;
    activeEffectsCache.at = Date.now();
  }
  return effectPctFrom(activeEffectsCache.rows, effect);
}

// ---- боевой пропуск: сезоны ----
export const PASS_DAYS = 30;
export function validateSeasonPayload(body, now = Date.now()) {
  const name = String((body && body.name) || "").trim().slice(0, 60);
  if (!name) return { error: "Нужно название сезона" };
  const start = body && body.startsAt ? Date.parse(body.startsAt) : now;
  if (!Number.isFinite(start)) return { error: "Неверная дата начала" };
  const days = Math.round(Number((body && body.days) || PASS_DAYS));
  if (!Number.isFinite(days) || days < 1 || days > 90) return { error: "Длительность: от 1 до 90 дней" };
  const price = body && body.price !== undefined && body.price !== "" ? Math.trunc(Number(body.price)) : PASS_PRICE;
  if (!Number.isFinite(price) || price < 0 || price > 5000) return { error: "Цена золотой дорожки: от 0 до 5000 Эфирита" };
  return { season: { name, price, startsAt: new Date(start).toISOString(), endsAt: new Date(start + days * 86400000).toISOString() } };
}
export function publicSeason(row) {
  if (!row) return null;
  const iso = (v) => (v ? new Date(v).toISOString() : null);
  return { id: row.id, name: row.name, startsAt: iso(row.starts_at || row.startsAt), endsAt: iso(row.ends_at || row.endsAt), price: Number(row.price ?? PASS_PRICE), owners: Number(row.owners || 0), createdLogin: row.created_login || null };
}
// текущий сезон: начался и не закончился; если таких несколько — последний начатый
export function currentSeason(rows, now = Date.now()) {
  const live = (rows || []).map(publicSeason).filter((x) => x && Date.parse(x.startsAt) <= now && Date.parse(x.endsAt) > now);
  live.sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
  return live[0] || null;
}

export function eventIsLive(row, now = Date.now()) {
  if (!row || row.active === false) return false;
  const start = row.startsAt ?? row.starts_at;
  const end = row.endsAt ?? row.ends_at;
  if (start) {
    const t = start instanceof Date ? start.getTime() : Date.parse(start);
    if (Number.isFinite(t) && t > now) return false;
  }
  if (end) {
    const t = end instanceof Date ? end.getTime() : Date.parse(end);
    if (Number.isFinite(t) && t < now) return false;
  }
  return true;
}

export function publicEvent(row) {
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body || "",
    icon: EVENT_ICON_KEYS.includes(row.icon) ? row.icon : (row.kind === "promo" ? "ui_promo" : "ui_event"),
    startsAt: row.starts_at || row.startsAt || null,
    endsAt: row.ends_at || row.endsAt || null,
    active: row.active !== false,
    sortOrder: Number(row.sort_order ?? row.sortOrder ?? 0) || 0,
    effect: EVENT_EFFECTS[row.effect] ? row.effect : "none",
    power: Number(row.power) || 0,
    createdLogin: row.created_login || row.createdLogin || null,
    createdAt: row.created_at || row.createdAt || null,
  };
}


const ITEM_IDS = new Set(ITEM_CATALOG.map((item) => item.id));

export const HUNT_STAMINA_MAX = 100;

export function refillStamina(data) {
  if (!data || typeof data !== "object") return data;
  data.staminaMax = HUNT_STAMINA_MAX;
  data.stamina = HUNT_STAMINA_MAX;
  data.staminaAt = Date.now();
  return data;
}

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
  await sql`
    CREATE TABLE IF NOT EXISTS game_events (
      id UUID PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      icon TEXT,
      starts_at TIMESTAMPTZ,
      ends_at TIMESTAMPTZ,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      sort_order INT NOT NULL DEFAULT 0,
      created_by UUID,
      created_login TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE game_events ADD COLUMN IF NOT EXISTS effect TEXT NOT NULL DEFAULT 'none'`;
  await sql`ALTER TABLE game_events ADD COLUMN IF NOT EXISTS power INT NOT NULL DEFAULT 0`;
  await sql`CREATE INDEX IF NOT EXISTS game_events_kind_sort ON game_events (kind, active, sort_order, created_at DESC)`;
  // сезоны боевого пропуска: прогресс игроков хранится в их сохранении и привязан к id сезона
  await sql`
    CREATE TABLE IF NOT EXISTS pass_seasons (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      starts_at TIMESTAMPTZ NOT NULL,
      ends_at TIMESTAMPTZ NOT NULL,
      created_login TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`;
  const eventCount = await sql`SELECT COUNT(*)::int AS n FROM game_events`;
  if (!eventCount[0]?.n) {
    await sql`
      INSERT INTO game_events (id, kind, title, body, icon, active, sort_order, created_login)
      VALUES
        (
          ${"a1111111-1111-4111-8111-111111111111"},
          ${"event"},
          ${"Искра над площадью"},
          ${"Над обелиском сгущаются знамения. Скоро откроются новые испытания."},
          ${"ui_event"},
          ${true},
          ${10},
          ${"system"}
        ),
        (
          ${"a2222222-2222-4222-8222-222222222222"},
          ${"promo"},
          ${"Эфирный прилив"},
          ${"В эти сутки площадь щедрее обычного. Следите за акциями бессмертных."},
          ${"ui_promo"},
          ${true},
          ${20},
          ${"system"}
        )
    `;
  }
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
    stamina: Number.isFinite(Number(data.stamina)) ? Math.max(0, Math.trunc(Number(data.stamina))) : HUNT_STAMINA_MAX,
    staminaMax: Number.isFinite(Number(data.staminaMax)) ? Math.max(1, Math.trunc(Number(data.staminaMax))) : HUNT_STAMINA_MAX,
    talentPoints: Number.isFinite(Number(hero.talents?.points)) ? Math.trunc(Number(hero.talents.points)) : 0,
    talentEarned: Number.isFinite(Number(hero.talents?.earned))
      ? Math.trunc(Number(hero.talents.earned))
      : talentPointsEarned(playerLevel(data, 1)),
    talentSpent: (() => {
      const s = hero.talents?.spent || {};
      const n = (Number(s.might) || 0) + (Number(s.stout) || 0) + (Number(s.ether) || 0);
      return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
    })(),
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
  sanitizeTalents(data);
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
  const row = rows[0] || null;
  if (row && row.data) {
    const purse = await walletBalance(sql, row.id).catch(() => null);
    if (purse !== null) row.data.etherit = purse;
  }
  return row;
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
      (CASE WHEN jsonb_typeof(p.data->'player'->'level') = 'number' THEN (p.data->'player'->>'level')::numeric ELSE 1 END)::float8 AS level
    FROM players p
    LEFT JOIN users u ON u.id = p.user_id
    ORDER BY (CASE WHEN jsonb_typeof(p.data->'player'->'level') = 'number' THEN (p.data->'player'->>'level')::numeric ELSE 1 END) DESC, p.updated_at DESC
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
  if (method === "GET" && reqPath === "/api/events") {
    const rows = await sql`
      SELECT id, kind, title, body, icon, starts_at, ends_at, active, sort_order, effect, power
      FROM game_events
      WHERE active = TRUE
      ORDER BY sort_order ASC, created_at DESC
    `;
    const now = Date.now();
    const items = rows.map(publicEvent).filter((row) => eventIsLive(row, now));
    let season = null;
    try {
      const srows = await sql`SELECT id, name, starts_at, ends_at, price FROM pass_seasons WHERE ends_at > NOW() - INTERVAL '1 day' ORDER BY starts_at DESC LIMIT 5`;
      season = currentSeason(srows, now);
    } catch (e) { season = null; }
    return send(req, res, 200, {
      now: new Date(now).toISOString(),
      season,
      events: items.filter((item) => item.kind === "event"),
      promotions: items.filter((item) => item.kind === "promo"),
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

  if (method === "GET" && rest === "/errors") {
    return send(req, res, 200, { ok: true, errors: await listReports(sql) });
  }
  if (method === "POST" && rest === "/errors/clear") {
    const body = await readBody(req).catch(() => ({}));
    const sig = body && typeof body.sig === "string" ? body.sig.slice(0, 40) : null;
    await clearReports(sql, sig);
    return send(req, res, 200, { ok: true });
  }
  if (method === "GET" && rest === "/flags") {
    return send(req, res, 200, { ok: true, flags: await listFlags(sql) });
  }
  if (method === "POST" && rest === "/flags/clear") {
    const body = await readBody(req).catch(() => ({}));
    const pid = body && typeof body.playerId === "string" && /^[0-9a-f-]{36}$/i.test(body.playerId) ? body.playerId : null;
    if (!pid) return send(req, res, 400, { error: "Invalid request" });
    await clearFlags(sql, pid);
    await insertAudit(sql, ctx, admin, "clear_flags", pid, {});
    return send(req, res, 200, { ok: true });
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

  if (method === "GET" && rest === "/pass") {
    const rows = await sql`SELECT s.id, s.name, s.starts_at, s.ends_at, s.price, s.created_login, (SELECT COUNT(*)::int FROM pass_owners o WHERE o.season_id = s.id) AS owners FROM pass_seasons s ORDER BY s.starts_at DESC LIMIT 30`;
    return send(req, res, 200, { seasons: rows.map(publicSeason), current: currentSeason(rows), days: PASS_DAYS });
  }

  if (method === "POST" && rest === "/pass") {
    const body = await readBody(req);
    const parsed = validateSeasonPayload(body);
    if (parsed.error) return send(req, res, 400, { error: parsed.error });
    const ss = parsed.season;
    const clash = await sql`SELECT id FROM pass_seasons WHERE starts_at < ${ss.endsAt} AND ends_at > ${ss.startsAt} LIMIT 1`;
    if (clash.length) return send(req, res, 409, { error: "В эти даты уже идёт другой сезон. Сначала завершите его." });
    const id = randomUUID();
    await sql`INSERT INTO pass_seasons (id, name, starts_at, ends_at, price, created_login) VALUES (${id}, ${ss.name}, ${ss.startsAt}, ${ss.endsAt}, ${ss.price}, ${admin.login})`;
    await insertAudit(sql, ctx, admin, "pass.create", id, ss);
    return send(req, res, 200, { success: true, id });
  }

  const passEnd = /^\/pass\/([A-Za-z0-9-]{8,64})\/end$/.exec(rest);
  if (method === "POST" && passEnd) {
    const id = passEnd[1];
    const r = await sql`UPDATE pass_seasons SET ends_at = LEAST(ends_at, NOW()) WHERE id = ${id} RETURNING id`;
    if (!r.length) return send(req, res, 404, { error: "Not found" });
    await insertAudit(sql, ctx, admin, "pass.end", id, {});
    return send(req, res, 200, { success: true });
  }

  const passPrice = /^\/pass\/([A-Za-z0-9-]{8,64})\/price$/.exec(rest);
  if (method === "POST" && passPrice) {
    const body = await readBody(req);
    const price = Math.trunc(Number(body && body.price));
    if (!Number.isFinite(price) || price < 0 || price > 5000) return send(req, res, 400, { error: "Цена: от 0 до 5000 Эфирита" });
    const r = await sql`UPDATE pass_seasons SET price = ${price} WHERE id = ${passPrice[1]} RETURNING id`;
    if (!r.length) return send(req, res, 404, { error: "Not found" });
    await insertAudit(sql, ctx, admin, "pass.price", passPrice[1], { price });
    return send(req, res, 200, { success: true, price });
  }

  // подарить золотую дорожку текущего сезона
  const passGive = rest.match(/^\/players\/([0-9a-f-]+)\/pass$/i);
  if (method === "POST" && passGive && isUuid(passGive[1])) {
    const season = await liveSeason(sql);
    if (!season) return send(req, res, 409, { error: "Сейчас сезона нет" });
    const hero = await sql`SELECT id FROM players WHERE id = ${passGive[1]}`;
    if (!hero.length) return send(req, res, 404, { error: "Not found" });
    const fresh = await grantPass(sql, passGive[1], season.id, "admin", 0);
    if (fresh) await insertAudit(sql, ctx, admin, "pass.give", passGive[1], { season: season.id });
    return send(req, res, 200, { success: true, already: !fresh, season: season.name });
  }

  if (method === "GET" && rest === "/events") {
    const rows = await sql`
      SELECT id, kind, title, body, icon, starts_at, ends_at, active, sort_order, effect, power, created_login, created_at
      FROM game_events
      ORDER BY sort_order ASC, created_at DESC
    `;
    return send(req, res, 200, { events: rows.map(publicEvent), icons: EVENT_ICON_KEYS, effects: EVENT_EFFECTS, presets: EVENT_PRESETS });
  }

  if (method === "POST" && rest === "/events") {
    const body = await readBody(req);
    const parsed = validateEventPayload(body);
    if (parsed.error) return send(req, res, 400, { error: parsed.error });
    const ev = parsed.event;
    const id = randomUUID();
    await sql`
      INSERT INTO game_events (id, kind, title, body, icon, starts_at, ends_at, active, sort_order, effect, power, created_by, created_login)
      VALUES (
        ${id}, ${ev.kind}, ${ev.title}, ${ev.body}, ${ev.icon},
        ${ev.startsAt}, ${ev.endsAt}, ${ev.active}, ${ev.sortOrder}, ${ev.effect}, ${ev.power},
        ${admin.userId}, ${admin.login}
      )
    `;
    activeEffectsCache.at = 0;
    await insertAudit(sql, ctx, admin, "event.create", id, { kind: ev.kind, title: ev.title, effect: ev.effect, power: ev.power });
    return send(req, res, 200, { success: true, id });
  }

  const eventOne = rest.match(/^\/events\/([0-9a-f-]+)$/i);
  if (eventOne && isUuid(eventOne[1])) {
    const id = eventOne[1];
    if (method === "POST") {
      const body = await readBody(req);
      const parsed = validateEventPayload(body);
      if (parsed.error) return send(req, res, 400, { error: parsed.error });
      const ev = parsed.event;
      const updated = await sql`
        UPDATE game_events
        SET kind = ${ev.kind},
            title = ${ev.title},
            body = ${ev.body},
            icon = ${ev.icon},
            starts_at = ${ev.startsAt},
            ends_at = ${ev.endsAt},
            active = ${ev.active},
            sort_order = ${ev.sortOrder},
            effect = ${ev.effect},
            power = ${ev.power},
            updated_at = NOW()
        WHERE id = ${id}
        RETURNING id
      `;
      if (!updated.length) return send(req, res, 404, { error: "Not found" });
      activeEffectsCache.at = 0;
      await insertAudit(sql, ctx, admin, "event.update", id, { kind: ev.kind, title: ev.title, active: ev.active, effect: ev.effect, power: ev.power });
      return send(req, res, 200, { success: true, id });
    }
    if (method === "DELETE") {
      const deleted = await sql`DELETE FROM game_events WHERE id = ${id} RETURNING id`;
      activeEffectsCache.at = 0;
      if (!deleted.length) return send(req, res, 404, { error: "Not found" });
      await insertAudit(sql, ctx, admin, "event.delete", id, {});
      return send(req, res, 200, { success: true });
    }
    return send(req, res, 405, { error: "Method not allowed" });
  }

  const etherGet = rest.match(/^\/players\/([0-9a-f-]+)\/ether$/i);
  if (method === "GET" && etherGet && isUuid(etherGet[1])) {
    return send(req, res, 200, { ok: true, ...(await etherLog(sql, etherGet[1])) });
  }

  const playerGet = rest.match(/^\/players\/([0-9a-f-]+)$/i);
  if (method === "GET" && playerGet && isUuid(playerGet[1])) {
    const row = await loadPlayerRow(sql, playerGet[1]);
    if (row) return send(req, res, 200, { player: publicPlayer(row, { includeSave: true }) });
    const user = await loadUserOnly(sql, playerGet[1]);
    if (user) return send(req, res, 200, { player: user });
    return send(req, res, 404, { error: "Not found" });
  }

  const playerAction = rest.match(/^\/players\/([0-9a-f-]+)\/(edit|grant-item|reset-quests|reset-talents|refill-stamina|ban|delete)$/i);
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
      // порог уровня по той же формуле, что в игре (xpNeed в public/index.html)
      const early = { 1: 0.2, 2: 0.3, 3: 0.45, 4: 0.6, 5: 0.75, 6: 0.85, 7: 0.95 }[level] || 1;
      data.player.experienceToNext = Math.round(Math.max(115, 55 * level) * (10 + 3 * level) * early);
      data.player.xpCurve = 3;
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
    if (changes.etherit !== undefined) await setEther(sql, row.id, changes.etherit, "admin:" + randomUUID());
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

  if (action === "reset-talents") {
    if (!row) return send(req, res, 400, { error: "У этого аккаунта ещё нет героя" });
    const data = cloneData(row);
    resetTalents(data);
    const saved = await writeSave(sql, row, data);
    await insertAudit(sql, ctx, admin, "player.reset_talents", row.id, {
      earned: data.player?.talents?.earned,
      points: data.player?.talents?.points,
    });
    const fresh = await loadPlayerRow(sql, row.id);
    return send(req, res, 200, { success: true, updatedAt: saved.updatedAt, player: publicPlayer(fresh, { includeSave: true }) });
  }

  if (action === "refill-stamina") {
    if (!row) return send(req, res, 400, { error: "У этого аккаунта ещё нет героя" });
    const data = cloneData(row);
    refillStamina(data);
    const saved = await writeSave(sql, row, data);
    await insertAudit(sql, ctx, admin, "player.refill_stamina", row.id, { stamina: data.stamina });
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
    await forgetHero(sql, row.id).catch((e) => console.error("forget hero", e));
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
