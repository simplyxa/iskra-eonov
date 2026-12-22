import { forgetHero } from "./hero-cleanup.js";
import { resolveAvatar } from "./avatars.js";
import { randomUUID } from "crypto";
import {
  SESSION_TTL_MS,
  hashPassword,
  verifyPassword,
  verifyTelegramAuth,
  pkcePair,
  newState,
  newToken,
  hashToken,
  tokenMatches,
  normalizeLogin,
  passwordOk,
  socialLoginHint,
} from "./auth-crypto.js";

const AUTH_LIMIT = 10;
const AUTH_WINDOW_MS = 60_000;
const authHits = new Map();

export const BAN_MESSAGE = "Аккаунт заблокирован";
export const MAX_HEROES = 5;

export function adminLoginsFromEnv(raw = process.env.ADMIN_LOGINS) {
  return [...new Set(String(raw || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean))];
}

export async function applyAdminLogins(sql) {
  const keys = adminLoginsFromEnv();
  for (const key of keys) {
    await sql`UPDATE users SET role = 'admin' WHERE login_normalized = ${key}`;
  }
}

export async function maybePromoteAdmin(sql, userId, loginNormalized) {
  if (!loginNormalized || !adminLoginsFromEnv().includes(loginNormalized)) return;
  await sql`UPDATE users SET role = 'admin' WHERE id = ${userId}`;
}


const KNOWN_HOSTS = new Set(["skyumbra.com", "www.skyumbra.com", "iskra-eonov.fly.dev"]);

// Keep OAuth redirects on whichever known domain the player came from.
export function publicBaseUrl(req) {
  const host = String(req?.headers?.host || "").toLowerCase().replace(/:\d+$/, "");
  if (KNOWN_HOSTS.has(host)) return `https://${host}`;
  const raw = String(process.env.PUBLIC_BASE_URL || "https://iskra-eonov.fly.dev").trim().replace(/\/+$/, "");
  return raw || "https://iskra-eonov.fly.dev";
}

export function enabledProviders() {
  const telegramUser = String(process.env.TELEGRAM_BOT_USERNAME || "").replace(/^@/, "").trim();
  return {
    google: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    discord: !!(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET),
    vk: !!(process.env.VK_CLIENT_ID && process.env.VK_CLIENT_SECRET),
    telegram: !!(process.env.TELEGRAM_BOT_TOKEN && telegramUser),
    telegramBotUsername: telegramUser || null,
  };
}

export async function initAuthTables(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY,
      login TEXT NOT NULL,
      login_normalized TEXT NOT NULL UNIQUE,
      password_salt TEXT,
      password_hash TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'player'`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ`;
  await sql`
    CREATE TABLE IF NOT EXISTS user_identities (
      provider TEXT NOT NULL,
      provider_user_id TEXT NOT NULL,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (provider, provider_user_id)
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS user_identities_user_id ON user_identities (user_id)`;
  await sql`
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions (user_id)`;
  await sql`
    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      code_verifier TEXT,
      attach_player_id UUID,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS user_id UUID`;
  // Раньше на аккаунт полагался один герой (уникальный индекс). Теперь до MAX_HEROES.
  await sql`DROP INDEX IF EXISTS players_one_per_user`;
  await sql`CREATE INDEX IF NOT EXISTS players_user_id ON players (user_id) WHERE user_id IS NOT NULL`;
}

export function allowAuthAttempt(ip) {
  const now = Date.now();
  const recent = (authHits.get(ip) || []).filter((t) => now - t < AUTH_WINDOW_MS);
  if (recent.length >= AUTH_LIMIT) {
    authHits.set(ip, recent);
    return false;
  }
  recent.push(now);
  authHits.set(ip, recent);
  if (authHits.size > 5000) {
    for (const [key, times] of authHits) {
      if (!times.some((t) => now - t < AUTH_WINDOW_MS)) authHits.delete(key);
    }
  }
  return true;
}

export async function getSessionUser(sql, presented) {
  if (!presented) return null;
  const hash = hashToken(presented);
  const rows = await sql`
    SELECT s.user_id, s.expires_at, u.login, u.role, u.banned_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${hash}
  `;
  if (!rows.length) return null;
  if (new Date(rows[0].expires_at).getTime() <= Date.now()) {
    await sql`DELETE FROM sessions WHERE token_hash = ${hash}`;
    return null;
  }
  const row = rows[0];
  return {
    userId: row.user_id,
    login: row.login,
    role: row.role === "admin" ? "admin" : "player",
    bannedAt: row.banned_at || null,
  };
}

// Герой аккаунта: указанный (если он принадлежит этому аккаунту), иначе самый свежий.
export async function playerIdForUser(sql, userId, preferredId) {
  if (preferredId) {
    const own = await sql`SELECT id FROM players WHERE id = ${preferredId} AND user_id = ${userId}`;
    if (own.length) return own[0].id;
  }
  const rows = await sql`SELECT id FROM players WHERE user_id = ${userId} ORDER BY updated_at DESC LIMIT 1`;
  return rows[0]?.id || null;
}

export async function heroCount(sql, userId) {
  const rows = await sql`SELECT COUNT(*)::int AS n FROM players WHERE user_id = ${userId}`;
  return rows[0]?.n || 0;
}

export async function listHeroes(sql, userId) {
  const rows = await sql`
    SELECT id, name, class_id, updated_at,
           data->'player'->>'level' AS level,
           data->'player'->>'className' AS class_name,
           avatar, data->'player'->>'gender' AS gender
    FROM players
    WHERE user_id = ${userId}
    ORDER BY created_at ASC, id ASC
  `;
  return rows.map((r) => {
    const level = Number(r.level);
    return {
      playerId: r.id,
      name: r.name,
      classId: r.class_id,
      className: r.class_name || null,
      avatar: resolveAvatar(r.avatar, r.class_id, r.gender),
      level: Number.isFinite(level) && level > 0 ? level : 1,
      updatedAt: r.updated_at,
    };
  });
}

export async function authorizePlayerAccess(sql, presented, playerRow) {
  if (!playerRow) return false;
  if (tokenMatches(presented, playerRow.token_hash)) return true;
  const session = await getSessionUser(sql, presented);
  if (session && playerRow.user_id && session.userId === playerRow.user_id) return true;
  return false;
}

async function createSession(sql, userId) {
  const token = newToken();
  const expires = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await sql`
    INSERT INTO sessions (token_hash, user_id, expires_at)
    VALUES (${hashToken(token)}, ${userId}, ${expires})
  `;
  return token;
}

async function uniqueSocialLogin(sql, provider, rawName) {
  for (let i = 0; i < 8; i++) {
    const hint = socialLoginHint(provider, i === 0 ? rawName : `${rawName || ""}${i}`);
    const key = hint.toLowerCase();
    const exists = await sql`SELECT 1 FROM users WHERE login_normalized = ${key} LIMIT 1`;
    if (!exists.length) return hint;
  }
  return socialLoginHint(provider, newToken().slice(0, 8));
}

async function attachPlayer(sql, userId, playerId) {
  if (!playerId) return null;
  if ((await heroCount(sql, userId)) >= MAX_HEROES) return null;
  const rows = await sql`
    UPDATE players
    SET user_id = ${userId}
    WHERE id = ${playerId} AND user_id IS NULL
    RETURNING id
  `;
  return rows[0]?.id || null;
}

async function verifiedAttachId(sql, presented, playerId, isUuid) {
  if (!playerId || !isUuid(playerId) || !presented) return null;
  const rows = await sql`SELECT id, token_hash, user_id FROM players WHERE id = ${playerId}`;
  if (!rows.length || rows[0].user_id) return null;
  if (!tokenMatches(presented, rows[0].token_hash)) return null;
  return rows[0].id;
}

async function userPublic(sql, userId, session) {
  const users = await sql`SELECT id, login, role, banned_at FROM users WHERE id = ${userId}`;
  if (!users.length) return null;
  const playerId = await playerIdForUser(sql, userId);
  let player = null;
  if (playerId) {
    const rows = await sql`
      SELECT id, name, class_id, data, updated_at FROM players WHERE id = ${playerId}
    `;
    if (rows.length) {
      const row = rows[0];
      const stored = row.data || {};
      player = {
        playerId: row.id,
        name: row.name,
        classId: row.class_id,
        data: stored,
        updatedAt: stored.updatedAt || row.updated_at,
      };
    }
  }
  return {
    success: true,
    session,
    userId,
    login: users[0].login,
    role: users[0].role === "admin" ? "admin" : "player",
    heroes: await listHeroes(sql, userId),
    maxHeroes: MAX_HEROES,
    // Самый свежий герой оставлен для совместимости со старыми клиентами.
    playerId: player ? player.playerId : null,
    name: player?.name,
    classId: player?.classId,
    data: player?.data || null,
    updatedAt: player?.updatedAt || null,
  };
}

async function finishSocialLogin(sql, { provider, providerUserId, displayName, attachPlayerId }) {
  const ident = await sql`
    SELECT user_id FROM user_identities
    WHERE provider = ${provider} AND provider_user_id = ${providerUserId}
  `;
  let userId;
  let isNew = false;
  if (ident.length) {
    userId = ident[0].user_id;
  } else {
    isNew = true;
    userId = randomUUID();
    const login = await uniqueSocialLogin(sql, provider, displayName);
    await sql`
      INSERT INTO users (id, login, login_normalized, password_salt, password_hash)
      VALUES (${userId}, ${login}, ${login.toLowerCase()}, NULL, NULL)
    `;
    await sql`
      INSERT INTO user_identities (provider, provider_user_id, user_id)
      VALUES (${provider}, ${providerUserId}, ${userId})
    `;
  }
  if (isNew && attachPlayerId) await attachPlayer(sql, userId, attachPlayerId);
  const status = await sql`SELECT banned_at, login_normalized FROM users WHERE id = ${userId}`;
  if (status[0]?.banned_at) return { error: "banned", message: BAN_MESSAGE };
  if (status[0]?.login_normalized) await maybePromoteAdmin(sql, userId, status[0].login_normalized);
  const session = await createSession(sql, userId);
  return userPublic(sql, userId, session);
}

function redirectHome(res, query, req) {
  const loc = `${publicBaseUrl(req)}/${query || ""}`;
  res.writeHead(302, { Location: loc, "Cache-Control": "no-store" });
  res.end();
}

function redirectWithSession(res, session, req) {
  // Token lives in the URL fragment so it is not sent to the server on later requests.
  res.writeHead(302, {
    Location: `${publicBaseUrl(req)}/?auth=ok#session=${encodeURIComponent(session)}`,
    "Cache-Control": "no-store",
  });
  res.end();
}

async function takeOauthState(sql, provider, state) {
  if (!state) return null;
  const rows = await sql`
    DELETE FROM oauth_states
    WHERE state = ${state} AND provider = ${provider} AND expires_at > NOW()
    RETURNING code_verifier, attach_player_id
  `;
  return rows[0] || null;
}

async function startOauth(sql, provider, presented, body, isUuid) {
  const { verifier, challenge } = pkcePair();
  const state = newState();
  const attachPlayerId = await verifiedAttachId(sql, presented, body?.playerId, isUuid);
  const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await sql`
    INSERT INTO oauth_states (state, provider, code_verifier, attach_player_id, expires_at)
    VALUES (${state}, ${provider}, ${verifier}, ${attachPlayerId}, ${expires})
  `;
  return { state, challenge };
}

async function exchangeForm(url, params) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error("oauth_exchange");
    err.detail = data;
    throw err;
  }
  return data;
}

export async function handleAuth(req, res, ctx) {
  const { method, reqPath, url, sql, send, readBody, bearerToken, clientIp, isUuid } = ctx;
  const presented = bearerToken(req);
  const providers = enabledProviders();
  const base = publicBaseUrl(req);

  if (method === "GET" && reqPath === "/api/auth/providers") {
    return send(req, res, 200, {
      google: providers.google,
      discord: providers.discord,
      vk: providers.vk,
      telegram: providers.telegram,
      telegramBotUsername: providers.telegram ? providers.telegramBotUsername : null,
    });
  }

  if (method === "GET" && reqPath === "/api/auth/me") {
    const session = await getSessionUser(sql, presented);
    if (!session) return send(req, res, 401, { error: "Unauthorized" });
    if (session.bannedAt) return send(req, res, 403, { error: "banned", message: BAN_MESSAGE });
    const body = await userPublic(sql, session.userId, null);
    if (!body) return send(req, res, 401, { error: "Unauthorized" });
    delete body.session;
    return send(req, res, 200, body);
  }

  if (method === "POST" && reqPath === "/api/auth/logout") {
    if (presented) await sql`DELETE FROM sessions WHERE token_hash = ${hashToken(presented)}`;
    return send(req, res, 200, { success: true });
  }

  if (method === "POST" && reqPath === "/api/auth/register") {
    if (!allowAuthAttempt(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = await readBody(req);
    const parsed = normalizeLogin(body.login);
    if (!parsed || !passwordOk(body.password)) {
      return send(req, res, 400, { error: "Проверьте логин и пароль" });
    }
    const exists = await sql`SELECT 1 FROM users WHERE login_normalized = ${parsed.key} LIMIT 1`;
    if (exists.length) return send(req, res, 409, { error: "Этот логин уже занят" });
    const { salt, hash } = await hashPassword(body.password);
    const userId = randomUUID();
    try {
      await sql`
        INSERT INTO users (id, login, login_normalized, password_salt, password_hash)
        VALUES (${userId}, ${parsed.login}, ${parsed.key}, ${salt}, ${hash})
      `;
    } catch {
      return send(req, res, 409, { error: "Этот логин уже занят" });
    }
    const attachId = await verifiedAttachId(sql, presented, body.playerId, isUuid);
    if (attachId) await attachPlayer(sql, userId, attachId);
    await maybePromoteAdmin(sql, userId, parsed.key);
    const session = await createSession(sql, userId);
    return send(req, res, 200, await userPublic(sql, userId, session));
  }

  if (method === "POST" && reqPath === "/api/auth/login") {
    if (!allowAuthAttempt(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = await readBody(req);
    const parsed = normalizeLogin(body.login);
    if (!parsed || typeof body.password !== "string") {
      return send(req, res, 401, { error: "Неверный логин или пароль" });
    }
    const rows = await sql`
      SELECT id, password_salt, password_hash, banned_at FROM users WHERE login_normalized = ${parsed.key}
    `;
    const row = rows[0];
    // Dummy work if the user is missing or has no password (social-only).
    const salt = row?.password_salt || "00".repeat(16);
    const hash = row?.password_hash || "00".repeat(64);
    const ok = row?.password_hash ? await verifyPassword(body.password, salt, hash) : false;
    if (!row || !ok) return send(req, res, 401, { error: "Неверный логин или пароль" });
    if (row.banned_at) return send(req, res, 403, { error: "banned", message: BAN_MESSAGE });
    await maybePromoteAdmin(sql, row.id, parsed.key);
    const session = await createSession(sql, row.id);
    return send(req, res, 200, await userPublic(sql, row.id, session));
  }

  if (method === "POST" && reqPath === "/api/auth/heroes/delete") {
    const session = await getSessionUser(sql, presented);
    if (!session) return send(req, res, 401, { error: "Unauthorized" });
    if (session.bannedAt) return send(req, res, 403, { error: "banned", message: BAN_MESSAGE });
    const body = await readBody(req);
    if (!isUuid(body.playerId)) return send(req, res, 400, { error: "Invalid request" });
    const removed = await sql`
      DELETE FROM players WHERE id = ${body.playerId} AND user_id = ${session.userId} RETURNING id
    `;
    if (!removed.length) return send(req, res, 404, { error: "Герой не найден" });
    await forgetHero(sql, body.playerId).catch((e) => console.error("forget hero", e));
    return send(req, res, 200, { success: true, heroes: await listHeroes(sql, session.userId), maxHeroes: MAX_HEROES });
  }

  if (method === "POST" && reqPath === "/api/auth/heroes/attach") {
    if (!allowAuthAttempt(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const session = await getSessionUser(sql, presented);
    if (!session) return send(req, res, 401, { error: "Unauthorized" });
    if (session.bannedAt) return send(req, res, 403, { error: "banned", message: BAN_MESSAGE });
    const body = await readBody(req);
    if (!isUuid(body.playerId) || typeof body.playerToken !== "string") {
      return send(req, res, 400, { error: "Invalid request" });
    }
    const rows = await sql`SELECT id, token_hash, user_id FROM players WHERE id = ${body.playerId}`;
    if (!rows.length || rows[0].user_id || !tokenMatches(body.playerToken, rows[0].token_hash)) {
      return send(req, res, 404, { error: "Герой не найден" });
    }
    if ((await heroCount(sql, session.userId)) >= MAX_HEROES) {
      return send(req, res, 409, { error: "hero_limit", message: `На аккаунте уже ${MAX_HEROES} героев` });
    }
    const attached = await attachPlayer(sql, session.userId, rows[0].id);
    if (!attached) return send(req, res, 409, { error: "hero_limit", message: `На аккаунте уже ${MAX_HEROES} героев` });
    return send(req, res, 200, { success: true, playerId: attached, heroes: await listHeroes(sql, session.userId), maxHeroes: MAX_HEROES });
  }

  if (method === "POST" && reqPath === "/api/auth/telegram") {
    if (!providers.telegram) return send(req, res, 404, { error: "Not found" });
    if (!allowAuthAttempt(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = await readBody(req);
    const checked = verifyTelegramAuth(body, process.env.TELEGRAM_BOT_TOKEN);
    if (!checked.ok) return send(req, res, 401, { error: "Не удалось войти" });
    const attachId = await verifiedAttachId(sql, presented, body.playerId, isUuid);
    const result = await finishSocialLogin(sql, {
      provider: "telegram",
      providerUserId: checked.id,
      displayName: checked.username || checked.firstName,
      attachPlayerId: attachId,
    });
    if (result?.error === "banned") return send(req, res, 403, { error: "banned", message: BAN_MESSAGE });
    return send(req, res, 200, result);
  }

  if (method === "POST" && reqPath === "/api/auth/google/start") {
    if (!providers.google) return send(req, res, 404, { error: "Not found" });
    if (!allowAuthAttempt(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = await readBody(req);
    const { state, challenge } = await startOauth(sql, "google", presented, body, isUuid);
    const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    auth.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID);
    auth.searchParams.set("redirect_uri", `${base}/api/auth/google/callback`);
    auth.searchParams.set("response_type", "code");
    auth.searchParams.set("scope", "openid email profile");
    auth.searchParams.set("state", state);
    auth.searchParams.set("code_challenge", challenge);
    auth.searchParams.set("code_challenge_method", "S256");
    return send(req, res, 200, { url: auth.toString() });
  }

  if (method === "GET" && reqPath === "/api/auth/google/callback") {
    try {
      if (!providers.google) return redirectHome(res, "?auth=error", req);
      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      const saved = await takeOauthState(sql, "google", state);
      if (!code || !saved) return redirectHome(res, "?auth=error", req);
      const token = await exchangeForm("https://oauth2.googleapis.com/token", {
        code,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${base}/api/auth/google/callback`,
        grant_type: "authorization_code",
        code_verifier: saved.code_verifier,
      });
      const infoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${token.access_token}` },
      });
      const info = await infoRes.json().catch(() => ({}));
      if (!info.sub) return redirectHome(res, "?auth=error", req);
      const result = await finishSocialLogin(sql, {
        provider: "google",
        providerUserId: String(info.sub),
        displayName: info.given_name || (info.email ? String(info.email).split("@")[0] : ""),
        attachPlayerId: saved.attach_player_id,
      });
      if (result?.error === "banned") return redirectHome(res, "?auth=banned", req);
      return redirectWithSession(res, result.session, req);
    } catch (err) {
      console.error("google oauth", err);
      return redirectHome(res, "?auth=error", req);
    }
  }

  if (method === "POST" && reqPath === "/api/auth/discord/start") {
    if (!providers.discord) return send(req, res, 404, { error: "Not found" });
    if (!allowAuthAttempt(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = await readBody(req);
    const { state, challenge } = await startOauth(sql, "discord", presented, body, isUuid);
    const auth = new URL("https://discord.com/api/oauth2/authorize");
    auth.searchParams.set("client_id", process.env.DISCORD_CLIENT_ID);
    auth.searchParams.set("redirect_uri", `${base}/api/auth/discord/callback`);
    auth.searchParams.set("response_type", "code");
    auth.searchParams.set("scope", "identify");
    auth.searchParams.set("state", state);
    auth.searchParams.set("code_challenge", challenge);
    auth.searchParams.set("code_challenge_method", "S256");
    return send(req, res, 200, { url: auth.toString() });
  }

  if (method === "GET" && reqPath === "/api/auth/discord/callback") {
    try {
      if (!providers.discord) return redirectHome(res, "?auth=error", req);
      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      const saved = await takeOauthState(sql, "discord", state);
      if (!code || !saved) return redirectHome(res, "?auth=error", req);
      const token = await exchangeForm("https://discord.com/api/oauth2/token", {
        code,
        client_id: process.env.DISCORD_CLIENT_ID,
        client_secret: process.env.DISCORD_CLIENT_SECRET,
        redirect_uri: `${base}/api/auth/discord/callback`,
        grant_type: "authorization_code",
        code_verifier: saved.code_verifier,
      });
      const infoRes = await fetch("https://discord.com/api/users/@me", {
        headers: { Authorization: `Bearer ${token.access_token}` },
      });
      const info = await infoRes.json().catch(() => ({}));
      if (!info.id) return redirectHome(res, "?auth=error", req);
      const result = await finishSocialLogin(sql, {
        provider: "discord",
        providerUserId: String(info.id),
        displayName: info.username || "",
        attachPlayerId: saved.attach_player_id,
      });
      if (result?.error === "banned") return redirectHome(res, "?auth=banned", req);
      return redirectWithSession(res, result.session, req);
    } catch (err) {
      console.error("discord oauth", err);
      return redirectHome(res, "?auth=error", req);
    }
  }

  if (method === "POST" && reqPath === "/api/auth/vk/start") {
    if (!providers.vk) return send(req, res, 404, { error: "Not found" });
    if (!allowAuthAttempt(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = await readBody(req);
    const { state, challenge } = await startOauth(sql, "vk", presented, body, isUuid);
    const auth = new URL("https://id.vk.com/authorize");
    auth.searchParams.set("client_id", process.env.VK_CLIENT_ID);
    auth.searchParams.set("redirect_uri", `${base}/api/auth/vk/callback`);
    auth.searchParams.set("response_type", "code");
    auth.searchParams.set("state", state);
    auth.searchParams.set("code_challenge", challenge);
    auth.searchParams.set("code_challenge_method", "S256");
    auth.searchParams.set("scope", "email");
    return send(req, res, 200, { url: auth.toString() });
  }

  if (method === "GET" && reqPath === "/api/auth/vk/callback") {
    try {
      if (!providers.vk) return redirectHome(res, "?auth=error", req);
      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      const deviceId = url.searchParams.get("device_id") || "";
      const saved = await takeOauthState(sql, "vk", state);
      if (!code || !saved) return redirectHome(res, "?auth=error", req);
      const params = {
        grant_type: "authorization_code",
        code,
        code_verifier: saved.code_verifier,
        client_id: process.env.VK_CLIENT_ID,
        client_secret: process.env.VK_CLIENT_SECRET,
        redirect_uri: `${base}/api/auth/vk/callback`,
        state,
        device_id: deviceId,
      };
      const token = await exchangeForm("https://id.vk.com/oauth2/auth", params);
      const infoRes = await fetch("https://id.vk.com/oauth2/user_info", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          access_token: token.access_token,
          client_id: process.env.VK_CLIENT_ID,
        }),
      });
      const info = await infoRes.json().catch(() => ({}));
      const user = info.user || info;
      const vkId = user.user_id || user.id;
      if (!vkId) return redirectHome(res, "?auth=error", req);
      const result = await finishSocialLogin(sql, {
        provider: "vk",
        providerUserId: String(vkId),
        displayName: user.first_name || user.screen_name || "",
        attachPlayerId: saved.attach_player_id,
      });
      if (result?.error === "banned") return redirectHome(res, "?auth=banned", req);
      return redirectWithSession(res, result.session, req);
    } catch (err) {
      console.error("vk oauth", err);
      return redirectHome(res, "?auth=error", req);
    }
  }

  return false;
}

export { hashToken, newToken, tokenMatches, verifiedAttachId, attachPlayer, createSession };
