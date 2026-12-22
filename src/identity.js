// Кто делает запрос. Номер героя (playerId) — не пропуск: героем управляет только тот,
// кто прислал его ключ или сессию аккаунта-владельца. Все разделы игры берут героя отсюда.
import { hashToken, tokenMatches } from "./auth-crypto.js";

const NOBODY = { id: null, name: "", level: 1, viaSession: false };

function levelOf(raw) {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 999) : 1;
}

export async function resolveHero(ctx, req, candidate) {
  const { sql, isUuid, bearerToken } = ctx;
  const id = isUuid && isUuid(candidate) ? candidate : null;
  // без базы (модульные проверки) сверять не с чем
  if (!sql) return id ? { ...NOBODY, id } : NOBODY;
  const token = bearerToken ? bearerToken(req) : null;
  if (!token) return NOBODY;
  const hash = hashToken(token);
  const rows = id
    ? await sql`
        SELECT p.id, p.name, p.token_hash, p.user_id, p.banned_at, u.banned_at AS user_banned,
          p.data->'player'->>'level' AS level, s.user_id AS session_user
        FROM players p
        LEFT JOIN users u ON u.id = p.user_id
        LEFT JOIN sessions s ON s.token_hash = ${hash} AND s.expires_at > NOW()
        WHERE p.id = ${id}`
    : await sql`
        SELECT p.id, p.name, p.token_hash, p.user_id, p.banned_at, u.banned_at AS user_banned,
          p.data->'player'->>'level' AS level, s.user_id AS session_user
        FROM sessions s
        JOIN players p ON p.user_id = s.user_id
        JOIN users u ON u.id = p.user_id
        WHERE s.token_hash = ${hash} AND s.expires_at > NOW()
        ORDER BY p.updated_at DESC LIMIT 1`;
  const row = rows[0];
  if (!row) return NOBODY;
  const viaSession = !!(row.session_user && row.user_id && row.session_user === row.user_id);
  if (!viaSession && !tokenMatches(token, row.token_hash)) return NOBODY;
  if (row.banned_at || row.user_banned) return NOBODY;
  return { id: row.id, name: row.name, level: levelOf(row.level), viaSession };
}
