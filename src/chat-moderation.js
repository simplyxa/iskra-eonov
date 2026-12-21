// Модерация чатов: удалённые админом (или скрытые по жалобам) сообщения.
// Клиенты держат последние сообщения у себя, поэтому сервер ещё 15 минут сообщает, какие id убрать.
const KEEP_MS = 15 * 60 * 1000;
const removed = new Map(); // канал → Map(id → время)

export function markRemoved(channel, id, now = Date.now()) {
  if (!removed.has(channel)) removed.set(channel, new Map());
  removed.get(channel).set(Number(id), now);
}

export function removedList(channel, now = Date.now()) {
  const m = removed.get(channel);
  if (!m) return [];
  const out = [];
  for (const [id, at] of m) {
    if (now - at > KEEP_MS) m.delete(id);
    else out.push(id);
  }
  return out;
}

// админ ли тот, кто прислал запрос (по сессии аккаунта)
export async function isAdminRequest(ctx, req) {
  const { sql, getSessionUser, bearerToken } = ctx;
  if (!sql || !getSessionUser || !bearerToken) return false;
  try {
    const s = await getSessionUser(sql, bearerToken(req));
    return !!(s && s.role === "admin" && !s.bannedAt);
  } catch {
    return false;
  }
}
