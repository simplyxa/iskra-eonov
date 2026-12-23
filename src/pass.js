// Золотая дорожка боевого пропуска. Кто её открыл, знает только сервер:
// цена берётся из сезона, Эфирит списывается из кошелька, покупка возможна один раз.
import { resolveHero } from "./identity.js";
import { withLock } from "./lock.js";
import { commitOnce, walletBalance } from "./ether.js";

export const PASS_PRICE = 500;

export async function initPassTables(sql) {
  await sql`ALTER TABLE pass_seasons ADD COLUMN IF NOT EXISTS price INT NOT NULL DEFAULT 500`;
  await sql`
    CREATE TABLE IF NOT EXISTS pass_owners (
      player_id UUID NOT NULL,
      season_id TEXT NOT NULL,
      source TEXT NOT NULL,
      price INT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (player_id, season_id)
    )`;
}

export async function liveSeason(sql) {
  const r = await sql`
    SELECT id, name, price FROM pass_seasons
    WHERE starts_at <= NOW() AND ends_at > NOW() ORDER BY starts_at DESC LIMIT 1`;
  return r[0] ? { id: r[0].id, name: r[0].name, price: Number(r[0].price) } : null;
}

export async function ownsPass(sql, playerId, seasonId) {
  const r = await sql`SELECT 1 AS ok FROM pass_owners WHERE player_id = ${playerId} AND season_id = ${seasonId}`;
  return r.length > 0;
}

export async function grantPass(sql, playerId, seasonId, source, price) {
  const r = await sql`
    INSERT INTO pass_owners (player_id, season_id, source, price) VALUES (${playerId}, ${seasonId}, ${source}, ${price})
    ON CONFLICT DO NOTHING RETURNING player_id`;
  return r.length > 0;
}

export async function buyPass(sql, playerId, seasonId) {
  return withLock("pass:" + playerId, async () => {
    const season = await liveSeason(sql);
    if (!season || season.id !== seasonId) return { status: 409, error: "no_season" };
    if (await ownsPass(sql, playerId, season.id)) return { status: 200, ok: true, premium: true, already: true, etherit: await walletBalance(sql, playerId) };
    // списание с проверкой остатка — одной командой; повтор после сбоя второй раз не спишет
    const paid = season.price > 0 ? await commitOnce(sql, playerId, "passbuy:" + season.id, "passbuy", -season.price) : { ok: true };
    if (!paid.ok) return { status: 409, error: paid.error, price: season.price, etherit: paid.balance };
    await grantPass(sql, playerId, season.id, "ether", season.price);
    return { status: 200, ok: true, premium: true, price: season.price, etherit: await walletBalance(sql, playerId) };
  });
}

export async function handlePass(req, res, ctx) {
  const { method, reqPath, url, sql, send, readBody, allowWrite, clientIp } = ctx;
  if (method === "GET" && reqPath === "/api/pass") {
    const season = await liveSeason(sql);
    if (!season) return send(req, res, 200, { ok: true, season: null, premium: false });
    const { id } = await resolveHero(ctx, req, url.searchParams.get("playerId"));
    return send(req, res, 200, { ok: true, season: season.id, price: season.price, known: !!id, premium: id ? await ownsPass(sql, id, season.id) : false });
  }
  if (method === "POST" && reqPath === "/api/pass/buy") {
    if (!allowWrite(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = await readBody(req);
    const { id } = await resolveHero(ctx, req, body && body.playerId);
    if (!id) return send(req, res, 401, { error: "need_player" });
    const { status, ...out } = await buyPass(sql, id, String((body && body.season) || ""));
    return send(req, res, status, out);
  }
  return send(req, res, 404, { error: "Not found" });
}
