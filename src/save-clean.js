// Числа героя в сохранении должны быть числами: по ним сервер считает рейтинги и списки.
// Одна испорченная запись («abc» вместо силы) иначе ломает рейтинг для всех.
const STATS = ["power", "vitality", "maxHealth", "accuracy", "speed", "will", "crit", "experience"];
const MAX = 1e12;

function toNumber(v, fallback) {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(-MAX, Math.min(MAX, n)) : fallback;
}

export function cleanSaveNumbers(data) {
  if (!data || typeof data !== "object") return data;
  const p = data.player;
  if (p && typeof p === "object" && !Array.isArray(p)) {
    for (const k of STATS) if (k in p) p[k] = toNumber(p[k], 0);
    // ранг видят другие игроки в профиле и рейтинге: только буквы
    if ("rank" in p && (typeof p.rank !== "string" || !/^[\p{L}\p{N} .'’-]{1,32}$/u.test(p.rank))) p.rank = "Искра";
    p.level = Math.max(1, Math.min(999, Math.floor(toNumber(p.level, 1))));
  }
  for (const k of ["gold", "etherit"]) if (k in data) data[k] = Math.max(0, toNumber(data[k], 0));
  return data;
}

const FUTURE_MS = 5 * 60 * 1000;
// Время сохранения с телефона. Часы, спешащие больше чем на 5 минут, заменяем серверными:
// дата из будущего не давала сохраняться с других устройств.
export function saveStamp(raw, now = Date.now()) {
  const t = raw ? new Date(raw).getTime() : NaN;
  if (!Number.isFinite(t) || t > now + FUTURE_MS || t < 0) return new Date(now).toISOString();
  return new Date(t).toISOString();
}
// та же поправка для уже записанных дат
export function storedStamp(raw, now = Date.now()) {
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? (t > now + FUTURE_MS ? 0 : t) : 0;
}
