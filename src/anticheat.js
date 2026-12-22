// Мягкая защита от читов: сохранение не блокируется, но слишком быстрый рост помечается.
// Помеченные герои не попадают в рейтинги, пока администратор не снимет отметку.
export const CHEAT = {
  // запас на одно сохранение и прирост за минуту реального времени между сохранениями
  level: { base: 3, perMin: 0.4 },
  etherit: { base: 1500, perMin: 40 },
  goldPerLevel: { base: 4000, perMin: 600 },
  might: { base: 300, share: 0.35, perMin: 25 },
  maxElapsedMin: 24 * 60,
  flagCooldownMs: 60 * 60 * 1000,
};

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function heroMight(p) {
  if (!p || typeof p !== "object") return 0;
  return n(p.power) * 3 + n(p.vitality) * 2 + n(p.maxHealth) * 0.12 + n(p.accuracy) * 2 + n(p.speed) * 2.5 + n(p.will) * 1.5 + n(p.crit) * 40;
}

// prev/next — сохранения целиком, elapsedSec — реальное время между записями на сервере
export function checkSave(prev, next, elapsedSec) {
  if (!prev || !next || !prev.player || !next.player) return [];
  const min = Math.min(CHEAT.maxElapsedMin, Math.max(0, n(elapsedSec) / 60));
  const lv0 = n(prev.player.level) || 1;
  const lv1 = n(next.player.level) || 1;
  const out = [];
  const dl = lv1 - lv0;
  const lvAllow = CHEAT.level.base + CHEAT.level.perMin * min;
  if (dl > lvAllow) out.push({ reason: "level", from: lv0, to: lv1, allow: Math.floor(lvAllow) });
  const de = n(next.etherit) - n(prev.etherit);
  const eAllow = CHEAT.etherit.base + CHEAT.etherit.perMin * min;
  if (de > eAllow) out.push({ reason: "etherit", from: n(prev.etherit), to: n(next.etherit), allow: Math.floor(eAllow) });
  const dg = n(next.gold) - n(prev.gold);
  const gAllow = (CHEAT.goldPerLevel.base + CHEAT.goldPerLevel.perMin * min) * Math.max(lv0, lv1);
  if (dg > gAllow) out.push({ reason: "gold", from: n(prev.gold), to: n(next.gold), allow: Math.floor(gAllow) });
  const m0 = heroMight(prev.player);
  const m1 = heroMight(next.player);
  // смена вещей, духа или ранга даёт скачок, поэтому запас — не меньше трети текущей мощи
  const mAllow = Math.max(CHEAT.might.base, m0 * CHEAT.might.share) + CHEAT.might.perMin * min + Math.max(0, dl) * 40;
  if (m1 - m0 > mAllow) out.push({ reason: "might", from: Math.round(m0), to: Math.round(m1), allow: Math.floor(mAllow) });
  return out;
}

export const REASON_TEXT = {
  level: "Уровень вырос слишком быстро",
  etherit: "Эфирит вырос слишком быстро",
  gold: "Золото выросло слишком быстро",
  ether_overspend: "Потрачено больше Эфирита, чем было",
  might: "Мощь (статы) выросла слишком быстро",
};

export async function initCheatTables(sql) {
  await sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS saved_at TIMESTAMPTZ`;
  await sql`
    CREATE TABLE IF NOT EXISTS save_flags (
      id SERIAL PRIMARY KEY,
      player_id UUID NOT NULL,
      reason TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}',
      cleared BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`;
  await sql`CREATE INDEX IF NOT EXISTS save_flags_by_player ON save_flags (player_id, cleared)`;
}

// записывает отметки; одна и та же причина у героя — не чаще раза в час
export async function recordFlags(sql, playerId, flags) {
  for (const f of flags) {
    const recent = await sql`
      SELECT 1 FROM save_flags WHERE player_id = ${playerId} AND reason = ${f.reason}
        AND created_at > NOW() - (${CHEAT.flagCooldownMs / 1000} * INTERVAL '1 second') LIMIT 1`;
    if (recent.length) continue;
    await sql`INSERT INTO save_flags (player_id, reason, details) VALUES (${playerId}, ${f.reason}, ${f})`;
  }
}

export async function listFlags(sql) {
  const rows = await sql`
    SELECT f.id, f.player_id, f.reason, f.details, f.cleared, f.created_at, p.name, p.class_id,
      p.data->'player'->>'level' AS level
    FROM save_flags f LEFT JOIN players p ON p.id = f.player_id
    WHERE f.cleared = FALSE
    ORDER BY f.created_at DESC LIMIT 200`;
  return rows.map((r) => ({
    id: Number(r.id), playerId: r.player_id, name: r.name || "—", classId: r.class_id, level: Number(r.level) || null,
    reason: r.reason, reasonText: REASON_TEXT[r.reason] || r.reason, details: r.details || {}, createdAt: r.created_at,
  }));
}

export async function clearFlags(sql, playerId) {
  await sql`UPDATE save_flags SET cleared = TRUE WHERE player_id = ${playerId} AND cleared = FALSE`;
}
