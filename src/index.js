import { resolveAvatar } from "./avatars.js";
import { handleWorldChat, initWorldChatTables, createSqlStore as createChatStore, welcomeHero } from "./world-chat.js";
import { handleOnline, initOnlineTables, createSqlStore as createOnlineStore } from "./online.js";
import { handleNews, initNewsTables, pushNews, createSqlStore as createNewsStore } from "./news.js";
import { handleRaid, initRaidTables, createSqlStore as createRaidStore } from "./raid.js";
import { handleArena, initArenaTables, createSqlStore as createArenaStore } from "./arena.js";
import { handleBlog, renderRobots, renderSitemap } from "./blog.js";
import { handleLegal, legalPaths } from "./legal.js";
import { handleForum, initForumTables, createSqlStore as createForumStore, sitemapThreads } from "./forum.js";
import { handlePantheon, initPantheonTables, createSqlStore as createPantheonStore, damageBonusPct } from "./pantheon.js";
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import zlib from "zlib";
import crypto, { randomUUID } from "crypto";
import { neon } from "@neondatabase/serverless";
import dotenv from "dotenv";
import { hashToken, newToken } from "./auth-crypto.js";
import { clientIp } from "./client-ip.js";
import { ETHER, initEtherTables, settleSave, walletBalance } from "./ether.js";
import { handlePass, initPassTables } from "./pass.js";
import { cleanSaveNumbers, saveStamp, storedStamp } from "./save-clean.js";
import {
  initAuthTables,
  handleAuth,
  getSessionUser,
  authorizePlayerAccess,
  playerIdForUser,
  attachPlayer,
  heroCount,
  applyAdminLogins,
  BAN_MESSAGE,
  MAX_HEROES,
} from "./auth.js";
import {
  handleAdmin,
  handlePublicAnnouncements,
  initAdminTables,
  accessIsBanned,
  activeEffectPct,
} from "./admin.js";
import { sanitizeTalents } from "./talents.js";
import { startChangelogJob } from "./changelog.js";
import { heroRatings, pantheonRatings } from "./ratings.js";
import { initSocialTables, handleSocial, purgeMail } from "./social.js";
import { betaHtml } from "./beta.js";
import { checkSave, initCheatTables, recordFlags } from "./anticheat.js";
import { allowErrorReport, cleanReport, initErrorTable, saveReport } from "./client-errors.js";
import { initWorldBossTables, handleWorldBoss, handleClock, createSqlStore } from "./world-boss.js";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "..", "public");
const artDir = path.resolve(publicDir, "art");
const gameFile = path.join(publicDir, "index.html");
// Бета-канал: новая версия игры сначала только для админа по адресу /beta.
// Если beta.html нет — /beta показывает обычную игру.
const betaFile = path.join(publicDir, "beta.html");


function computeArtVersion() {
  if (process.env.ART_VERSION) return String(process.env.ART_VERSION).slice(0, 16);
  try {
    const names = fs
      .readdirSync(artDir)
      .filter((n) => n.endsWith(".webp") || n === "manifest.json")
      .sort();
    const h = crypto.createHash("sha1");
    for (const n of names) {
      const st = fs.statSync(path.join(artDir, n));
      h.update(n);
      h.update(String(st.size));
    }
    return h.digest("hex").slice(0, 8);
  } catch {
    return "dev";
  }
}
const ART_VERSION = computeArtVersion();

// Своя версия у каждой картинки (хеш содержимого): новая картинка в обновлении не сбрасывает кэш остальных.
function computeArtHashes() {
  const out = {};
  try {
    for (const n of fs.readdirSync(artDir)) {
      if (!/^[a-z0-9_]+\.(webp|json)$/.test(n)) continue;
      out[n] = crypto.createHash("sha1").update(fs.readFileSync(path.join(artDir, n))).digest("hex").slice(0, 8);
    }
  } catch { /* нет папки — останется общая версия */ }
  return out;
}
const ART_HASH = computeArtHashes();
const ART_HASH_JSON = JSON.stringify(ART_HASH);

function computeCacheVersion() {
  const h = crypto.createHash("sha1");
  h.update(ART_VERSION);
  h.update(String(process.env.GAME_BUILD_NUMBER || process.env.GITHUB_RUN_NUMBER || "dev"));
  for (const rel of ["index.html", "sw.js", "manifest.webmanifest", "admin.html"]) {
    try {
      const st = fs.statSync(path.join(publicDir, rel));
      h.update(rel);
      h.update(String(st.size));
      h.update(String(Math.floor(st.mtimeMs)));
    } catch { /* missing */ }
  }
  return h.digest("hex").slice(0, 8);
}
const CACHE_VERSION = computeCacheVersion();

function readAppVersion() {
  const raw = String(process.env.GAME_BUILD_NUMBER || process.env.GITHUB_RUN_NUMBER || "").trim();
  const sha = String(process.env.GAME_GIT_SHA || process.env.GITHUB_SHA || "").replace(/^#/, "").slice(0, 7);
  const builtAt = String(process.env.GAME_BUILD_TIME || "").trim() || null;
  if (/^\d+$/.test(raw)) {
    return {
      label: "Skyumbra v1." + raw,
      app: "1." + raw,
      major: 1,
      minor: Number(raw),
      sha: sha || null,
      builtAt,
      dev: false,
    };
  }
  return {
    label: "Skyumbra v1.dev",
    app: "dev",
    major: 1,
    minor: null,
    sha: sha || null,
    builtAt,
    dev: true,
  };
}
let APP_VERSION = readAppVersion();

function versionIsBakedIn() {
  const raw = String(process.env.GAME_BUILD_NUMBER || process.env.GITHUB_RUN_NUMBER || "").trim();
  return /^\d+$/.test(raw);
}

async function resolveAppVersion() {
  // Build-args set a definitive version; do not replace it with a GitHub lookup.
  if (versionIsBakedIn()) return;
  if (!process.env.FLY_APP_NAME && process.env.NODE_ENV !== "production") return;
  const url = "https://api.github.com/repos/simplyxa/iskra-eonov/actions/workflows/fly.yml/runs?per_page=10";
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "skyumbra" },
    });
    if (!res.ok) return;
    const data = await res.json();
    const runs = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
    const run = runs.find((r) => r.head_branch === "main" && r.run_number) || runs[0];
    const n = run && Number(run.run_number);
    if (!n) return;
    // A deploy often boots before the current workflow run is visible in the
    // unauthenticated API. Allow a later lookup to upgrade the label.
    if (!APP_VERSION.dev && APP_VERSION.minor != null && n <= APP_VERSION.minor) return;
    const sha = String(run.head_sha || "").slice(0, 7) || APP_VERSION.sha;
    APP_VERSION = {
      label: "Skyumbra v1." + n,
      app: "1." + n,
      major: 1,
      minor: n,
      sha: sha || null,
      builtAt: run.run_started_at || APP_VERSION.builtAt,
      dev: false,
    };
  } catch (err) {
    console.error("version lookup", err);
  }
}

function scheduleVersionRefresh() {
  if (versionIsBakedIn()) return;
  if (!process.env.FLY_APP_NAME && process.env.NODE_ENV !== "production") return;
  let tries = 0;
  const tick = () => {
    tries += 1;
    resolveAppVersion()
      .catch((err) => console.error("version refresh", err))
      .finally(() => {
        if (tries < 6) setTimeout(tick, tries < 3 ? 5000 : 20000);
      });
  };
  setTimeout(tick, 5000);
}

function injectVersions(text) {
  return String(text)
    // ссылки на картинки в разметке и стилях — сразу с версией конкретного файла
    .replace(/\/art\/([a-z0-9_]+\.(?:webp|json))\?v=__ART_VERSION__/g, (m, n) => "/art/" + n + "?v=" + (ART_HASH[n] || ART_VERSION))
    .replaceAll("__ART_HASH_JSON__", ART_HASH_JSON)
    .replaceAll("__ART_VERSION__", ART_VERSION)
    .replaceAll("__CACHE_VERSION__", CACHE_VERSION)
    .replaceAll("__GAME_VERSION__", APP_VERSION.app)
    .replaceAll("__GAME_LABEL__", APP_VERSION.label)
    .replaceAll("__GAME_SHA__", APP_VERSION.sha || "");
}


const port = process.env.PORT || 3000;
const databaseUrl = process.env.DATABASE_URL;
const MAX_BODY = 128 * 1024;
const WRITE_LIMIT = 120;
const WRITE_WINDOW_MS = 60_000;
const writeHits = new Map();
const CLASS_IDS = new Set(["guardian", "void_herald", "dawn_blade", "star_priest", "ether_shadow"]);

if (!databaseUrl) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const sql = neon(databaseUrl);
// Хранилища живут весь процесс: в них держатся лимиты частоты сообщений.
const chatStore = createChatStore(sql);
const onlineStore = createOnlineStore(sql);
const pantheonStore = createPantheonStore(sql);
const forumStore = createForumStore(sql);
const arenaStore = createArenaStore(sql);
const newsStore = createNewsStore(sql);
const raidStore = createRaidStore(sql);
const bossStore = createSqlStore(sql);
// участник Пантеона для рейда: id и имя Пантеона, число участников
async function raidMemberOf(playerId) {
  const m = await pantheonStore.memberOf(playerId);
  if (!m) return null;
  const p = await pantheonStore.getPantheon(m.pantheonId);
  if (!p) return null;
  return { pantheonId: p.id, pantheonName: p.name, count: await pantheonStore.memberCount(p.id), playerName: m.name };
}
const onNewsEvent = (ev) => pushNews(newsStore, ev);

async function initDb() {
  await sql`
    CREATE TABLE IF NOT EXISTS players (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL,
      class_id TEXT NOT NULL,
      data JSONB NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS token_hash TEXT`;
  // Выбранный портрет героя (id из src/avatars.js); пусто = первый портрет класса и пола.
  await sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS avatar TEXT`;
  // Номера для ников по умолчанию «Игрок_N»: общий счётчик, номера не повторяются.
  await sql`CREATE SEQUENCE IF NOT EXISTS player_nick_seq START 1000`;
  await initAuthTables(sql);
  await initPantheonTables(sql);
  await initWorldChatTables(sql);
  await initOnlineTables(sql);
  await initForumTables(sql);
  await initArenaTables(sql);
  await initNewsTables(sql);
  await initRaidTables(sql);
  await initCheatTables(sql);
  await initErrorTable(sql);
  await initSocialTables(sql);
  await initEtherTables(sql);
  await initPassTables(sql);
  // Разовая замена старого имени по умолчанию «Бессмертный» на «Игрок_номер».
  await sql`CREATE TABLE IF NOT EXISTS app_migrations (id TEXT PRIMARY KEY, done_at TIMESTAMPTZ DEFAULT NOW())`;
  const nickDone = await sql`SELECT 1 FROM app_migrations WHERE id = 'default_nick_v1'`;
  if (!nickDone.length) try {
    const renamed = await sql`
      WITH t AS (
        SELECT id, 'Игрок_' || nextval('player_nick_seq')::text AS nn
        FROM players WHERE name = 'Бессмертный' ORDER BY created_at
      )
      UPDATE players p
      SET name = t.nn,
          data = jsonb_set(jsonb_set(p.data, '{player,name}', to_jsonb(t.nn::text)), '{updatedAt}',
                 to_jsonb(to_char(NOW() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))),
          updated_at = NOW()
      FROM t WHERE p.id = t.id
      RETURNING p.id
    `;
    await sql`
      UPDATE pantheon_members m SET player_name = p.name
      FROM players p WHERE p.id = m.player_id AND m.player_name = 'Бессмертный'
    `;
    await sql`INSERT INTO app_migrations (id) VALUES ('default_nick_v1') ON CONFLICT DO NOTHING`;
    console.log(`Ники по умолчанию: переименовано героев — ${renamed.length}`);
  } catch (e) {
    console.error("Миграция ников не выполнена, повторим при следующем запуске:", e);
  }
  await initAdminTables(sql);
  await applyAdminLogins(sql);
  await initWorldBossTables(sql);
  console.log("DB ready");
}

// HTML игры весит ~740 КБ. Без сжатия на мобильной сети он качается секундами,
// а заставка всё это время стоит с пустой полоской. Сжатое тело кэшируем в памяти.
const compressedPages = new Map();
function sendHtml(req, res, html, cacheControl) {
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": cacheControl || "no-cache",
    "X-Content-Type-Options": "nosniff",
    Vary: "Accept-Encoding",
  };
  const accepted = String(req.headers["accept-encoding"] || "");
  const enc = /\bbr\b/.test(accepted) ? "br" : /\bgzip\b/.test(accepted) ? "gzip" : null;
  if (!enc) {
    res.writeHead(200, headers);
    return res.end(html);
  }
  const key = enc + ":" + crypto.createHash("sha1").update(html).digest("hex");
  let body = compressedPages.get(key);
  if (!body) {
    const raw = Buffer.from(html, "utf8");
    body = enc === "br"
      ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })
      : zlib.gzipSync(raw, { level: 6 });
    if (compressedPages.size >= 8) compressedPages.clear();
    compressedPages.set(key, body);
  }
  res.writeHead(200, { ...headers, "Content-Encoding": enc, "Content-Length": body.length });
  return res.end(body);
}

function allowWrite(ip) {
  const now = Date.now();
  const recent = (writeHits.get(ip) || []).filter((t) => now - t < WRITE_WINDOW_MS);
  if (recent.length >= WRITE_LIMIT) {
    writeHits.set(ip, recent);
    return false;
  }
  recent.push(now);
  writeHits.set(ip, recent);
  if (writeHits.size > 5000) {
    for (const [key, times] of writeHits) {
      if (!times.some((t) => now - t < WRITE_WINDOW_MS)) writeHits.delete(key);
    }
  }
  return true;
}

// Приветствия новых героев в чате: не больше трёх с одного адреса за час, чтобы ими не залили чат.
const welcomeHits = new Map();
function allowWelcome(ip) {
  const now = Date.now();
  const recent = (welcomeHits.get(ip) || []).filter((t) => now - t < 60 * 60_000);
  if (recent.length >= 3) return false;
  recent.push(now);
  if (welcomeHits.size > 5000) welcomeHits.clear();
  welcomeHits.set(ip, recent);
  return true;
}

// Эфирит считает сервер (src/ether.js). ETHER_STRICT=1 включаем, когда новая версия игры выйдет для всех:
// после этого старые версии не могут прислать свой остаток.
async function settleEther(id, data, prev) {
  const ops = Array.isArray(data.etherOps) ? data.etherOps : [];
  const giftX2 = ops.some((o) => String((o && o.i) || "").startsWith("gift:")) && (await activeEffectPct(sql, "gift").catch(() => 0)) > 0;
  const r = await settleSave(sql, id, data, prev, { giftX2, strict: process.env.ETHER_STRICT === "1" });
  if (!r) return null;
  if (r.rejected.length) console.warn("ether rejected", id, r.rejected.slice(0, 10).join(" "));
  if (r.short > ETHER.overspendFlag) await recordFlags(sql, id, [{ reason: "ether_overspend", short: r.short }]).catch((e) => console.error("anticheat", e));
  return { balance: r.balance, ack: r.ack };
}
async function withWallet(id, stored) {
  const b = await walletBalance(sql, id);
  return b === null || !stored ? stored : { ...stored, etherit: b };
}

function originAllowed(origin) {
  if (!origin) return false;
  const extras = String(process.env.CORS_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const list = new Set([
    "https://iskra-eonov.fly.dev",
    "https://skyumbra.com",
    "https://www.skyumbra.com",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    ...extras,
  ]);
  if (list.has(origin)) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin) return {};
  if (!originAllowed(origin)) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    Vary: "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
}

function bearerToken(req) {
  const header = req.headers.authorization || "";
  const match = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(header);
  return match ? match[1] : null;
}

function isUuid(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function cleanName(name) {
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 20) return null;
  if (!/^[\p{L}\p{N} _.'’-]+$/u.test(trimmed)) return null;
  return trimmed;
}

function readBody(req) {
  const declared = Number(req.headers["content-length"] || 0);
  if (declared > MAX_BODY) {
    const err = new Error("too_large");
    err.status = 413;
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        const err = new Error("too_large");
        err.status = 413;
        req.destroy();
        fail(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        if (!raw) return resolve({});
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          const err = new Error("bad_json");
          err.status = 400;
          return reject(err);
        }
        resolve(parsed);
      } catch (e) {
        if (e && e.status) return reject(e);
        const err = new Error("bad_json");
        err.status = 400;
        reject(err);
      }
    });
    req.on("error", (e) => fail(e));
  });
}

const PUBLIC_ASSETS = [
  { url: "/manifest.webmanifest", file: "manifest.webmanifest", type: "application/manifest+json; charset=utf-8", replace: true },
  { url: "/sw.js", file: "sw.js", type: "application/javascript; charset=utf-8", replace: true, sw: true },
  { url: "/icons/icon-192.png", file: "icons/icon-192.png", type: "image/png" },
  { url: "/icons/icon-512.png", file: "icons/icon-512.png", type: "image/png" },
  { url: "/icons/icon-192-maskable.png", file: "icons/icon-192-maskable.png", type: "image/png" },
  { url: "/icons/icon-512-maskable.png", file: "icons/icon-512-maskable.png", type: "image/png" },
  { url: "/icons/apple-touch-icon.png", file: "icons/apple-touch-icon.png", type: "image/png" },
  { url: "/apple-touch-icon.png", file: "icons/apple-touch-icon.png", type: "image/png" },
];

function servePublicAsset(req, res, reqPath) {
  const spec = PUBLIC_ASSETS.find((a) => a.url === reqPath);
  if (!spec) return false;
  const filePath = path.resolve(publicDir, spec.file);
  if (!filePath.startsWith(publicDir + path.sep)) {
    send(req, res, 404, { error: "Not found" });
    return true;
  }
  let data;
  try {
    data = fs.readFileSync(filePath);
  } catch {
    send(req, res, 404, { error: "Not found" });
    return true;
  }
  if (spec.replace) data = Buffer.from(injectVersions(data.toString("utf8")));
  const headers = {
    "Content-Type": spec.type,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": spec.sw || spec.replace ? "no-cache" : "public, max-age=86400",
  };
  if (spec.sw) headers["Service-Worker-Allowed"] = "/";
  res.writeHead(200, headers);
  res.end(data);
  return true;
}

const musicDir = path.resolve(path.dirname(artDir), "music");

// Музыка: /music/<имя>.m4a, с поддержкой Range (Safari без неё не играет <audio>).
function serveMusic(req, res, reqPath, url) {
  if (!reqPath.startsWith("/music/")) return false;
  const name = path.basename(reqPath);
  if (reqPath !== "/music/" + name || !/^[a-z0-9_]+\.m4a$/.test(name)) {
    send(req, res, 404, { error: "Not found" });
    return true;
  }
  const filePath = path.resolve(musicDir, name);
  let stat;
  try { stat = fs.statSync(filePath); } catch { stat = null; }
  if (!stat || filePath !== musicDir + path.sep + name) {
    send(req, res, 404, { error: "Not found" });
    return true;
  }
  const size = stat.size;
  const versioned = !!(url && url.searchParams && url.searchParams.get("v"));
  const base = {
    "Content-Type": "audio/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": versioned ? "public, max-age=31536000, immutable" : "public, max-age=86400",
    "X-Content-Type-Options": "nosniff",
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    end = Math.min(end, size - 1);
    if (!(start >= 0 && start <= end)) {
      res.writeHead(416, { ...base, "Content-Range": "bytes */" + size });
      res.end();
      return true;
    }
    res.writeHead(206, { ...base, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
    if (req.method === "HEAD") { res.end(); return true; }
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return true;
  }
  res.writeHead(200, { ...base, "Content-Length": size });
  if (req.method === "HEAD") { res.end(); return true; }
  fs.createReadStream(filePath).pipe(res);
  return true;
}

function serveArt(req, res, reqPath, url) {
  if (reqPath !== "/art" && !reqPath.startsWith("/art/")) return false;
  const name = path.basename(reqPath);
  // npc_mentor_elara.webp и item_health_potion.webp входят в тот же шаблон.
  if (reqPath !== "/art/" + name || !/^[a-z0-9_]+\.(webp|json)$/.test(name)) {
    send(req, res, 404, { error: "Not found" });
    return true;
  }
  const filePath = path.resolve(artDir, name);
  if (filePath !== artDir + path.sep + name) {
    send(req, res, 404, { error: "Not found" });
    return true;
  }
  let data;
  try {
    data = fs.readFileSync(filePath);
  } catch {
    send(req, res, 404, { error: "Not found" });
    return true;
  }
  const isWebp = name.endsWith(".webp");
  const versioned = !!(url && url.searchParams && url.searchParams.get("v"));
  let cache;
  if (isWebp && versioned) cache = "public, max-age=31536000, immutable";
  else if (isWebp) cache = "public, max-age=86400";
  else cache = "public, max-age=300";
  res.writeHead(200, {
    "Content-Type": isWebp ? "image/webp" : "application/json; charset=utf-8",
    "Content-Length": data.length,
    "Cache-Control": cache,
    "X-Content-Type-Options": "nosniff",
  });
  res.end(data);
  return true;
}

function send(req, res, status, data) {
  const cors = corsHeaders(req);
  if (cors === null) {
    res.writeHead(403, {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(JSON.stringify({ error: "Origin not allowed" }));
    return;
  }
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    ...cors,
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

// Любая ошибка запроса остаётся ошибкой этого запроса: сервер продолжает работать.
const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    const status = err && (err.status === 413 || err.status === 400) ? err.status : 500;
    if (status === 500) console.error(err);
    if (res.headersSent) return res.end();
    try { send(req, res, status, { error: status === 413 ? "Payload too large" : status === 400 ? "Invalid request" : "Internal error" }); } catch (e) { console.error(e); res.destroy(); }
  });
});
process.on("unhandledRejection", (err) => console.error("unhandledRejection", err));

async function handleRequest(req, res) {
  let url;
  try {
    // адрес берём только из пути: заголовок Host присылает клиент, он бывает любым
    url = new URL("http://localhost" + (String(req.url || "/").startsWith("/") ? req.url : "/"));
  } catch {
    return send(req, res, 400, { error: "Invalid request" });
  }
  const reqPath = url.pathname;
  const method = req.method || "GET";

  if (method === "OPTIONS") {
    const cors = corsHeaders(req);
    if (cors === null) return send(req, res, 403, { error: "Origin not allowed" });
    res.writeHead(204, cors);
    return res.end();
  }

  try {
    if (reqPath.startsWith("/api/auth/")) {
      const handled = await handleAuth(req, res, {
        method,
        reqPath,
        url,
        sql,
        send,
        readBody,
        bearerToken,
        clientIp,
        isUuid,
      });
      if (handled !== false) return;
    }

    if (method === "GET" && (reqPath === "/api/announcements" || reqPath === "/api/events")) {
      const handled = await handlePublicAnnouncements(req, res, {
        method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid,
      });
      if (handled !== false) return;
    }

    if (reqPath === "/api/admin" || reqPath.startsWith("/api/admin/")) {
      const handled = await handleAdmin(req, res, {
        method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid,
      });
      if (handled !== false) return;
    }

    if (method === "GET" && reqPath === "/api") {
      return send(req, res, 200, {
        name: "Skyumbra API",
        status: "ok",
        version: APP_VERSION.label,
        art: ART_VERSION,
        play: "/",
      });
    }

    if (method === "GET" && reqPath === "/api/clock") {
      return handleClock(req, res, { send, url });
    }

    if (method === "GET" && (reqPath === "/api/world-boss" || reqPath === "/api/world-boss/") ||
        (method === "POST" && (reqPath === "/api/world-boss/hit" || reqPath === "/api/world-boss/claim"))) {
      return handleWorldBoss(req, res, {
        method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid,
        getSessionUser, playerIdForUser, allowWrite, store: bossStore,
        damageBonus: async (pid) => (await damageBonusPct(pantheonStore, pid)) + (await activeEffectPct(sql, "boss").catch(() => 0)),
        onEvent: onNewsEvent,
      });
    }

    if (method === "POST" && reqPath === "/api/client-error") {
      if (!allowErrorReport(clientIp(req))) return send(req, res, 429, { ok: false });
      let body;
      try { body = await readBody(req); } catch { return send(req, res, 400, { ok: false }); }
      const r = cleanReport(body);
      if (!r) return send(req, res, 400, { ok: false });
      try { await saveReport(sql, r); } catch (e) { console.error("client-error", e); }
      return send(req, res, 200, { ok: true });
    }

    if (method === "GET" && (reqPath === "/api/ratings" || reqPath === "/api/ratings/pantheons")) {
      const pid = url.searchParams.get("playerId");
      const playerId = pid && isUuid(pid) ? pid : null;
      try {
        const body = reqPath === "/api/ratings/pantheons" ? await pantheonRatings(sql, playerId) : await heroRatings(sql, url.searchParams.get("kind") || "might", playerId);
        return send(req, res, 200, body);
      } catch (e) {
        console.error("ratings", e);
        return send(req, res, 500, { ok: false, error: "ratings_failed" });
      }
    }

    if (reqPath.startsWith("/api/social/")) {
      return handleSocial(req, res, {
        method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid,
        getSessionUser, playerIdForUser, allowWrite,
      });
    }

    if (reqPath === "/api/online" || reqPath === "/api/online/list") {
      return handleOnline(req, res, { method, reqPath, send, url, isUuid, store: onlineStore });
    }

    if (reqPath === "/api/chat" || reqPath.startsWith("/api/chat/")) {
      return handleWorldChat(req, res, {
        method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid,
        getSessionUser, playerIdForUser, allowWrite, store: chatStore,
      });
    }

    if (reqPath === "/api/pantheon" || reqPath.startsWith("/api/pantheon/")) {
      return handlePantheon(req, res, {
        method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid,
        getSessionUser, playerIdForUser, allowWrite, store: pantheonStore,
      });
    }

    if (reqPath === "/api/arena" || reqPath.startsWith("/api/arena/")) {
      return handleArena(req, res, {
        method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid,
        getSessionUser, playerIdForUser, allowWrite, store: arenaStore, onEvent: onNewsEvent,
      });
    }

    if (reqPath === "/api/raid" || reqPath.startsWith("/api/raid/")) {
      return handleRaid(req, res, {
        method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid,
        getSessionUser, playerIdForUser, allowWrite, store: raidStore, memberOf: raidMemberOf, onEvent: onNewsEvent,
      });
    }

    if (reqPath === "/api/news" || reqPath === "/api/news/") {
      return handleNews(req, res, {
        method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid,
        getSessionUser, playerIdForUser, allowWrite, store: newsStore,
      });
    }

    if (reqPath === "/api/pass" || reqPath.startsWith("/api/pass/")) {
      return handlePass(req, res, { method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid, allowWrite });
    }

    if (reqPath.startsWith("/api/forum")) {
      return handleForum(req, res, {
        method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid,
        getSessionUser, playerIdForUser, allowWrite, store: forumStore,
      });
    }

    if (method === "GET" && reqPath === "/api/version") {
      return send(req, res, 200, {
        label: APP_VERSION.label,
        app: APP_VERSION.app,
        art: ART_VERSION,
        version: ART_VERSION,
        sha: APP_VERSION.sha,
        builtAt: APP_VERSION.builtAt,
        cache: CACHE_VERSION,
        dev: APP_VERSION.dev,
      });
    }

    if (method === "POST" && reqPath === "/api/nick") {
      if (!allowWrite(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
      const r = await sql`SELECT nextval('player_nick_seq') AS n`;
      return send(req, res, 200, { nick: "Игрок_" + String(r[0].n) });
    }

    if (method === "GET" && reqPath === "/health") {
      const rows = await sql`SELECT 1 as ok`;
      return send(req, res, 200, {
        status: "ok",
        db: rows[0]?.ok === 1,
        label: APP_VERSION.label,
        art: ART_VERSION,
      });
    }

    if (method === "POST" && reqPath === "/api/save") {
      if (!allowWrite(clientIp(req))) {
        return send(req, res, 429, { error: "Too many requests" });
      }
      const body = await readBody(req);
      const name = cleanName(body.name);
      const classId = body.classId;
      const data = body.data;
      if (!name || typeof classId !== "string" || !CLASS_IDS.has(classId)) {
        return send(req, res, 400, { error: "Invalid request" });
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        return send(req, res, 400, { error: "Invalid request" });
      }
      if (body.playerId !== undefined && body.playerId !== null && !isUuid(body.playerId)) {
        return send(req, res, 400, { error: "Invalid request" });
      }
      if (body.updatedAt !== undefined && (typeof body.updatedAt !== "string" || body.updatedAt.length > 40)) {
        return send(req, res, 400, { error: "Invalid request" });
      }
      const presented = bearerToken(req);
      const session = await getSessionUser(sql, presented);
      let id = body.playerId || randomUUID();
      const clientStamp = body.updatedAt || data.updatedAt;
      const updatedAt = saveStamp(clientStamp);
      cleanSaveNumbers(data);
      data.updatedAt = updatedAt;
      data.playerId = id;
      sanitizeTalents(data);
      // Аватар: только из набора своего класса и пола, иначе первый портрет набора.
      const heroInfo = data.player && typeof data.player === "object" ? data.player : null;
      const avatar = resolveAvatar(heroInfo && heroInfo.avatar, classId, heroInfo && heroInfo.gender);
      if (heroInfo) heroInfo.avatar = avatar;
      if (session?.bannedAt) {
        return send(req, res, 403, { error: "banned", message: BAN_MESSAGE });
      }
      let existing = await sql`
        SELECT updated_at, name, class_id, data, token_hash, user_id, banned_at, saved_at
        FROM players WHERE id = ${id}
      `;
      if (!existing.length && session) {
        // Игра не должна плодить копии героя: если в аккаунте уже есть герой с тем же именем и классом
        // и не слабее присланного, это тот же герой с потерянным номером. Работаем с ним.
        const level = Math.max(1, Math.min(200, parseInt(data.player && data.player.level, 10) || 1));
        const twin = await sql`
          SELECT id FROM players
          WHERE user_id = ${session.userId} AND name = ${name} AND class_id = ${classId}
            AND (CASE WHEN jsonb_typeof(data->'player'->'level') = 'number' THEN (data->'player'->>'level')::numeric ELSE 1 END) <= ${level}
          ORDER BY updated_at DESC LIMIT 1
        `;
        if (twin.length) {
          id = twin[0].id;
          data.playerId = id;
          existing = await sql`
            SELECT updated_at, name, class_id, data, token_hash, user_id, banned_at, saved_at
            FROM players WHERE id = ${id}
          `;
        }
      }
      if (!existing.length) {
        const token = newToken();
        if (session && (await heroCount(sql, session.userId)) >= MAX_HEROES) {
          return send(req, res, 409, { error: "hero_limit", message: `На аккаунте уже ${MAX_HEROES} героев` });
        }
        const userId = session ? session.userId : null;
        const ether = await settleEther(id, data, null);
        await sql`
          INSERT INTO players (id, name, class_id, data, updated_at, token_hash, user_id, avatar, saved_at)
          VALUES (${id}, ${name}, ${classId}, ${data}, ${updatedAt}, ${hashToken(token)}, ${userId}, ${avatar}, NOW())
          ON CONFLICT (id) DO NOTHING
        `;
        // новый герой: приветствие в общем чате (не ждём, ошибки не мешают сохранению)
        if (allowWelcome(clientIp(req))) welcomeHero(chatStore, { playerId: id, name }).catch(() => {});
        return send(req, res, 200, { success: true, playerId: id, updatedAt, token, avatar, ether });
      }
      const row = existing[0];
      if (await accessIsBanned(sql, { session, playerRow: row })) {
        return send(req, res, 403, { error: "banned", message: BAN_MESSAGE });
      }
      if (!row.token_hash && row.user_id && !(await authorizePlayerAccess(sql, presented, row))) {
        return send(req, res, 401, { error: "Unauthorized" });
      }
      if (!row.token_hash) {
        const token = newToken();
        const claimed = await sql`
          UPDATE players
          SET token_hash = ${hashToken(token)}
          WHERE id = ${id} AND token_hash IS NULL
          RETURNING id
        `;
        if (!claimed.length) return send(req, res, 401, { error: "Unauthorized" });
        row.token_hash = hashToken(token);
        const serverTs = storedStamp(row.updated_at);
        const clientTs = new Date(updatedAt).getTime();
        if (serverTs > clientTs) {
          const stored = await withWallet(id, row.data || {});
          return send(req, res, 409, {
            error: "newer_exists",
            playerId: id,
            name: row.name,
            classId: row.class_id,
            data: stored,
            updatedAt: stored.updatedAt || row.updated_at,
            token,
          });
        }
        const ether = await settleEther(id, data, row.data);
        await sql`
          UPDATE players
          SET name = ${name}, class_id = ${classId}, data = ${data}, updated_at = ${updatedAt}, avatar = ${avatar}, saved_at = NOW()
          WHERE id = ${id}
        `;
        return send(req, res, 200, { success: true, playerId: id, updatedAt, token, avatar, ether });
      }
      const allowed = await authorizePlayerAccess(sql, presented, row);
      if (!allowed) {
        return send(req, res, 401, { error: "Unauthorized" });
      }
      if (session && !row.user_id) await attachPlayer(sql, session.userId, id);
      const serverTs = storedStamp(row.updated_at);
      const clientTs = new Date(updatedAt).getTime();
      if (serverTs > clientTs) {
        const stored = await withWallet(id, row.data || {});
        return send(req, res, 409, {
          error: "newer_exists",
          playerId: id,
          name: row.name,
          classId: row.class_id,
          data: stored,
          updatedAt: stored.updatedAt || row.updated_at,
        });
      }
      const ether = await settleEther(id, data, row.data);
      // мягкая проверка правдоподобия: сохранение проходит, подозрительный рост помечается
      if (row.saved_at) {
        try {
          const flags = checkSave(row.data, data, (Date.now() - new Date(row.saved_at).getTime()) / 1000);
          if (flags.length) await recordFlags(sql, id, flags);
        } catch (e) { console.error("anticheat", e); }
      }
      await sql`
        UPDATE players
        SET name = ${name}, class_id = ${classId}, data = ${data}, updated_at = ${updatedAt}, avatar = ${avatar}, saved_at = NOW()
        WHERE id = ${id}
      `;
      return send(req, res, 200, { success: true, playerId: id, updatedAt, avatar, ether });
    }

    if (method === "GET" && reqPath.startsWith("/api/load/")) {
      const playerId = reqPath.slice("/api/load/".length);
      if (!isUuid(playerId)) return send(req, res, 404, { error: "Not found" });
      const rows = await sql`
        SELECT id, name, class_id, data, updated_at, token_hash, user_id, banned_at, avatar
        FROM players WHERE id = ${playerId}
      `;
      if (!rows.length || !rows[0].token_hash) {
        return send(req, res, 401, { error: "Unauthorized" });
      }
      if (!(await authorizePlayerAccess(sql, bearerToken(req), rows[0]))) {
        return send(req, res, 401, { error: "Unauthorized" });
      }
      const row = rows[0];
      const loadSession = await getSessionUser(sql, bearerToken(req));
      if (await accessIsBanned(sql, { session: loadSession, playerRow: row })) {
        return send(req, res, 403, { error: "banned", message: BAN_MESSAGE });
      }
      const stored = await withWallet(row.id, row.data || {});
      const storedHero = stored.player && typeof stored.player === "object" ? stored.player : null;
      return send(req, res, 200, {
        playerId: row.id,
        name: row.name,
        classId: row.class_id,
        avatar: resolveAvatar(row.avatar || (storedHero && storedHero.avatar), row.class_id, storedHero && storedHero.gender),
        data: stored,
        updatedAt: stored.updatedAt || row.updated_at,
      });
    }

    if (method === "GET" && reqPath === "/api/players") {
      return send(req, res, 404, { error: "Not found" });
    }

    // Блог (для поисковиков) и форум: сервер отдаёт готовые страницы; в игре блога нет, из блога есть кнопка «Играть».
    if (method === "GET" && reqPath === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" });
      return res.end(renderRobots(req));
    }
    if (method === "GET" && reqPath === "/sitemap.xml") {
      let extra = [];
      try { extra = await sitemapThreads(forumStore, 300); } catch (e) { console.error(e); }
      extra = extra.concat(legalPaths().map((loc) => ({ loc, pr: "0.2" })));
      res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" });
      return res.end(renderSitemap(req, extra));
    }
    if (method === "GET" && (reqPath === "/terms" || reqPath === "/privacy" || reqPath === "/contacts") && handleLegal(req, res, reqPath)) return;
    if (method === "GET" && (reqPath === "/blog" || reqPath.startsWith("/blog/"))) {
      if (handleBlog(req, res, reqPath)) return;
    }
    if (reqPath === "/forum" || reqPath.startsWith("/forum/")) {
      const done = await handleForum(req, res, {
        method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid,
        getSessionUser, playerIdForUser, allowWrite, store: forumStore,
      });
      if (done !== false) return;
    }

    // "/" отдаёт тонкую оболочку с iframe: на iPhone обновление игры перезагружает только iframe,
    // а окно приложения не трогается (иначе внизу остаётся полоса 62 px).
    if (method === "GET" && reqPath === "/") {
      try {
        return sendHtml(req, res, fs.readFileSync(path.join(publicDir, "shell.html"), "utf8"));
      } catch (e) {
        console.error(e);
        return send(req, res, 404, { error: "Not found" });
      }
    }

    if (method === "GET" && (reqPath === "/play" || reqPath === "/play/" || reqPath === "/game" || reqPath === "/play/index.html")) {
      try {
        const html = injectVersions(fs.readFileSync(gameFile, "utf8"));
        return sendHtml(req, res, html);
      } catch (e) {
        console.error(e);
        return send(req, res, 404, { error: "Not found" });
      }
    }

    if (method === "GET" && (reqPath === "/beta" || reqPath === "/beta/")) {
      // пускаем только админа: пропуск sk_beta ставит игра после входа админа
      const ck = /(?:^|;\s*)sk_beta=([A-Za-z0-9_-]{20,200})/.exec(req.headers.cookie || "");
      let admin = null;
      try { admin = ck && sql ? await getSessionUser(sql, ck[1]) : null; } catch { admin = null; }
      if (!admin || admin.role !== "admin" || admin.bannedAt) {
        res.writeHead(302, { Location: "/game?nobeta=1", "Cache-Control": "no-store" });
        return res.end();
      }
      try {
        const file = fs.existsSync(betaFile) ? betaFile : gameFile;
        const html = betaHtml(injectVersions(fs.readFileSync(file, "utf8")));
        return sendHtml(req, res, html, "no-store, private");
      } catch (e) {
        console.error(e);
        return send(req, res, 404, { error: "Not found" });
      }
    }

    if (method === "GET" && (reqPath === "/admin" || reqPath === "/admin/")) {
      try {
        const html = fs.readFileSync(path.join(publicDir, "admin.html"), "utf8");
        return sendHtml(req, res, html);
      } catch (e) {
        console.error(e);
        return send(req, res, 404, { error: "Not found" });
      }
    }

    if (method === "GET" && servePublicAsset(req, res, reqPath)) return;
    if (method === "GET" && serveArt(req, res, reqPath, url)) return;
    if ((method === "GET" || method === "HEAD") && serveMusic(req, res, reqPath, url)) return;

    send(req, res, 404, { error: "Not found" });
  } catch (err) {
    if (err && err.status === 413) return send(req, res, 413, { error: "Payload too large" });
    if (err && err.status === 400) return send(req, res, 400, { error: "Invalid request" });
    console.error(err);
    if (res.headersSent) return res.end();
    send(req, res, 500, { error: "Internal error" });
  }
}

initDb()
  .then(() => resolveAppVersion())
  .then(() => {
    server.listen(port, "0.0.0.0", () => {
      console.log(`Server running on port ${port}`, APP_VERSION.label);
    });
    scheduleVersionRefresh();
    if (sql) startChangelogJob(sql);
    // письма живут 7 дней: сгоревшие удаляем раз в час
    if (sql) setInterval(() => { purgeMail(sql).catch((e) => console.error("mail purge", e)); }, 60 * 60 * 1000).unref();
  })
  .catch((err) => {
    console.error("Failed to init DB", err);
    process.exit(1);
  });
