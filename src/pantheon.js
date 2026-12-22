import { etherMove, walletBalance } from "./ether.js";
import { resolveHero } from "./identity.js";
import { withLock } from "./lock.js";
import { markRemoved, removedList, isAdminRequest } from "./chat-moderation.js";
import { rowAvatar, playerAvatar, rowFrame, playerFrame } from "./avatars.js";
// Пантеоны — гильдии бессмертных.
// Логика не зависит от хранилища: store реализует createMemoryStore() и createSqlStore().
import { jerusalemDay } from "./world-boss.js";

export const PANTHEON = {
  createCostEtherit: 50,
  baseSeats: 10,
  maxSeats: 40,
  nameMin: 3,
  nameMax: 20,
  descMax: 120,
  chatMax: 200,
  chatKeep: 100,
  chatGapMs: 2000,
  contributeMin: 100,
  contributeMax: 100000,
  contributeDayMax: 200000,
  xpLevelBase: 100000,
  xpPerRequestMax: 50000,
  xpDayMax: 200000,
  giftBaseGold: 100,
  maxLevel: 10,
  maxBuildingLevel: 10,
  leaveCooldownMs: 0, // паузы после выхода нет
  reportHideAt: 3,
  emblems: ["flame", "tower", "wing", "eye", "blade", "star", "wave", "crown"],
};

export const BUILDINGS = {
  council: { name: "Зал совета", desc: "+2 места за уровень" },
  treasury: { name: "Казна", desc: "Дар Пантеона: +100 золота в день за уровень" },
  sanctuary: { name: "Святилище", desc: "+1% опыта и золота за уровень" },
  bastion: { name: "Бастион", desc: "+2% урона по мировому боссу за уровень" },
};

const BAD_WORDS = [
  "хуй", "хуя", "хуе", "пизд", "ебан", "ебат", "ебал", "блят", "бляд", "сука", "суки", "мудак", "пидор", "пидар",
  "гондон", "долбоеб", "залуп", "шлюх", "нацист", "fuck", "shit", "bitch", "nigger", "faggot", "cunt",
];

export function normalizeName(name) {
  return String(name || "").toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

function squash(text) {
  return normalizeName(text).replace(/[^a-zа-я0-9]/g, "");
}

// В чатах мат разрешён (игра 18+, у игрока есть переключатель «Скрывать мат»), а оскорбления групп — нет.
const SLURS = ["пидор", "пидар", "нацист", "nigger", "faggot"];
export function hasSlurs(text) {
  const flat = squash(text);
  return SLURS.some((w) => flat.includes(w));
}
// текст для чата: мат остаётся, оскорбления групп закрываются звёздочками
export function chatText(clean) {
  return hasSlurs(clean) ? clean.replace(/\S/g, "*") : clean;
}

export function hasBadWords(text) {
  const flat = squash(text);
  return BAD_WORDS.some((w) => flat.includes(w));
}

export function cleanPantheonName(raw) {
  const name = String(raw || "").replace(/\s+/g, " ").trim();
  if (name.length < PANTHEON.nameMin || name.length > PANTHEON.nameMax) return { ok: false, error: "bad_name_length" };
  if (!/^[A-Za-zА-Яа-яЁё0-9][A-Za-zА-Яа-яЁё0-9 \-']*$/.test(name)) return { ok: false, error: "bad_name_chars" };
  if (hasBadWords(name)) return { ok: false, error: "bad_name_words" };
  return { ok: true, name };
}

export function cleanText(raw, max) {
  return String(raw == null ? "" : raw).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function levelFromXp(xp) {
  const v = Math.max(0, Number(xp) || 0);
  let level = 1;
  while (level < PANTHEON.maxLevel && v >= PANTHEON.xpLevelBase * level * level) level += 1;
  return level;
}

export function xpForNextLevel(level) {
  return level >= PANTHEON.maxLevel ? null : PANTHEON.xpLevelBase * level * level;
}

export function seatsFor(level, councilLevel) {
  return Math.min(PANTHEON.maxSeats, PANTHEON.baseSeats + (Math.max(1, level) - 1) + 2 * (councilLevel || 0));
}

export function upgradeCost(currentLevel) {
  const n = Math.max(0, currentLevel) + 1;
  return 1000 * n * n;
}

export function bonusesFor(levels) {
  const l = levels || {};
  return {
    xpGoldPct: (l.sanctuary || 0) * 1,
    bossDamagePct: (l.bastion || 0) * 2,
    giftGold: PANTHEON.giftBaseGold * (1 + (l.treasury || 0)),
    seatsBonus: (l.council || 0) * 2,
  };
}

// Вошедший игрок — один участник Пантеона, даже если id героя менялся: оставляем главную запись, дубли убираем.
export async function settleAccount(store, playerId) {
  if (!playerId || !store.accountMembers) return playerId;
  const rows = await store.accountMembers(playerId);
  if (!rows.length) return playerId;
  const keep = rows.slice().sort((a, b) => (ROLE_RANK[b.role] || 0) - (ROLE_RANK[a.role] || 0) || (b.playerId === playerId) - (a.playerId === playerId) || (a.mid || 0) - (b.mid || 0))[0];
  for (const r of rows) if (r.playerId !== keep.playerId) await store.removeMember(r.playerId);
  return keep.playerId;
}

function fail(status, error, extra) {
  return { ok: false, status, error, ...(extra || {}) };
}

const ROLE_RANK = { leader: 3, elder: 2, member: 1 };

export function createMemoryStore(seed) {
  const d = {
    seq: { pantheon: 0, member: 0, request: 0, chat: 0, report: 0 },
    pantheons: new Map(),
    members: new Map(), // playerId -> row
    buildings: new Map(), // pid:b -> level
    requests: [],
    chat: [],
    reports: [],
    cooldowns: new Map(),
    gifts: new Map(),
    contribs: new Map(),
    xpDay: new Map(),
    chatLast: new Map(),
    players: new Map(),
    bossDamage: new Map(),
  };
  if (seed && seed.players) for (const p of seed.players) d.players.set(p.id, { ...p });
  return {
    kind: "memory",
    chatLast: d.chatLast,
    async playerInfo(id) { return d.players.get(id) || null; },
    async setPlayer(p) { d.players.set(p.id, { ...p }); },
    async memberOf(playerId) { const m = d.members.get(playerId); return m ? { ...m } : null; },
    async accountMembers(playerId) {
      const me = d.players.get(playerId);
      const out = [];
      for (const [pid, row] of d.members) if (pid === playerId || (me && me.userId && d.players.get(pid)?.userId === me.userId)) out.push({ ...row });
      return out;
    },
    async getPantheon(id) { const p = d.pantheons.get(Number(id)); return p ? { ...p } : null; },
    async findByName(norm) { for (const p of d.pantheons.values()) if (p.nameNorm === norm) return { ...p }; return null; },
    async createPantheon(rec) { d.seq.pantheon += 1; const row = { id: d.seq.pantheon, xp: 0, treasury: 0, createdAt: new Date(), ...rec }; d.pantheons.set(row.id, row); return { ...row }; },
    async updatePantheon(id, patch) { const p = d.pantheons.get(Number(id)); if (p) Object.assign(p, patch); return p ? { ...p } : null; },
    async deletePantheon(id) {
      d.pantheons.delete(Number(id));
      for (const [k, m] of d.members) if (m.pantheonId === Number(id)) d.members.delete(k);
      for (const k of [...d.buildings.keys()]) if (k.startsWith(id + ":")) d.buildings.delete(k);
      d.requests = d.requests.filter((r) => r.pantheonId !== Number(id));
      d.chat = d.chat.filter((c) => c.pantheonId !== Number(id));
    },
    async listPantheons({ q, limit }) {
      const all = [...d.pantheons.values()].filter((p) => !q || p.nameNorm.includes(q));
      all.sort((a, b) => b.xp - a.xp || a.id - b.id);
      return all.slice(0, limit || 20).map((p) => ({ ...p }));
    },
    async rankOf(pantheon) {
      return [...d.pantheons.values()].filter((p) => p.xp > pantheon.xp || (p.xp === pantheon.xp && p.id < pantheon.id)).length + 1;
    },
    async members(pantheonId) { return [...d.members.values()].filter((m) => m.pantheonId === Number(pantheonId)).map((m) => ({ ...m, avatar: playerAvatar(d.players.get(m.playerId)), frame: playerFrame(d.players.get(m.playerId)) })).sort((a, b) => (ROLE_RANK[b.role] - ROLE_RANK[a.role]) || (b.contributed - a.contributed) || a.mid - b.mid); },
    async memberCount(pantheonId) { return [...d.members.values()].filter((m) => m.pantheonId === Number(pantheonId)).length; },
    async memberByMid(pantheonId, mid) { for (const m of d.members.values()) if (m.pantheonId === Number(pantheonId) && m.mid === Number(mid)) return { ...m }; return null; },
    async addMember(row) { d.seq.member += 1; const m = { mid: d.seq.member, contributed: 0, xpGiven: 0, joinedAt: new Date(), ...row, pantheonId: Number(row.pantheonId) }; d.members.set(m.playerId, m); return { ...m }; },
    async updateMember(playerId, patch) { const m = d.members.get(playerId); if (m) Object.assign(m, patch); return m ? { ...m } : null; },
    async removeMember(playerId) { d.members.delete(playerId); },
    async buildingLevels(pantheonId) { const out = {}; for (const b of Object.keys(BUILDINGS)) out[b] = d.buildings.get(pantheonId + ":" + b) || 0; return out; },
    async setBuilding(pantheonId, b, level) { d.buildings.set(pantheonId + ":" + b, level); },
    async addRequest(r) { d.seq.request += 1; const row = { rid: d.seq.request, createdAt: new Date(), ...r, pantheonId: Number(r.pantheonId) }; d.requests.push(row); return { ...row }; },
    async requests(pantheonId) { return d.requests.filter((r) => r.pantheonId === Number(pantheonId)).map((r) => ({ ...r })); },
    async requestOf(playerId) { const r = d.requests.find((x) => x.playerId === playerId); return r ? { ...r } : null; },
    async removeRequestsOf(playerId) { d.requests = d.requests.filter((r) => r.playerId !== playerId); },
    async removeRequest(rid) { d.requests = d.requests.filter((r) => r.rid !== Number(rid)); },
    async addChat(row) {
      d.seq.chat += 1;
      const c = { id: d.seq.chat, hidden: false, createdAt: new Date(), ...row, pantheonId: Number(row.pantheonId) };
      d.chat.push(c);
      const mine = d.chat.filter((x) => x.pantheonId === c.pantheonId);
      if (mine.length > PANTHEON.chatKeep * 2) {
        const cut = mine.slice(0, mine.length - PANTHEON.chatKeep).map((x) => x.id);
        d.chat = d.chat.filter((x) => !cut.includes(x.id));
      }
      return { ...c };
    },
    async chat(pantheonId, sinceId) { return d.chat.filter((c) => c.pantheonId === Number(pantheonId) && c.id > (sinceId || 0) && !c.hidden).slice(-PANTHEON.chatKeep).map((c) => ({ ...c, avatar: playerAvatar(d.players.get(c.playerId)), frame: playerFrame(d.players.get(c.playerId)) })); },
    async chatMessage(id) { const c = d.chat.find((x) => x.id === Number(id)); return c ? { ...c } : null; },
    async hideChat(id) { const c = d.chat.find((x) => x.id === Number(id)); if (c) c.hidden = true; },
    async addReport(r) {
      if (d.reports.some((x) => x.reporterId === r.reporterId && x.kind === r.kind && x.target === r.target)) return { duplicate: true, count: d.reports.filter((x) => x.kind === r.kind && x.target === r.target).length };
      d.seq.report += 1; d.reports.push({ id: d.seq.report, createdAt: new Date(), ...r });
      return { duplicate: false, count: d.reports.filter((x) => x.kind === r.kind && x.target === r.target).length };
    },
    async cooldown(playerId) { return PANTHEON.leaveCooldownMs > 0 ? d.cooldowns.get(playerId) || 0 : 0; },
    async setCooldown(playerId, until) { d.cooldowns.set(playerId, until); },
    async gift(playerId, day) { return !!d.gifts.get(day + ":" + playerId); },
    async setGift(playerId, day) { d.gifts.set(day + ":" + playerId, true); },
    async contributedToday(playerId, day) { return d.contribs.get(day + ":" + playerId) || 0; },
    async addContribution(playerId, day, amount) { const k = day + ":" + playerId; d.contribs.set(k, (d.contribs.get(k) || 0) + amount); },
    async xpToday(playerId, day) { return d.xpDay.get(day + ":" + playerId) || 0; },
    async addXpToday(playerId, day, amount) { const k = day + ":" + playerId; d.xpDay.set(k, (d.xpDay.get(k) || 0) + amount); },
    async bossDamage(pantheonId) { return d.bossDamage.get(Number(pantheonId)) || 0; },
    setBossDamage(pantheonId, v) { d.bossDamage.set(Number(pantheonId), v); },
  };
}

export async function initPantheonTables(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS pantheons (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      name_norm TEXT NOT NULL UNIQUE,
      emblem TEXT NOT NULL DEFAULT 'flame',
      description TEXT NOT NULL DEFAULT '',
      leader_id UUID NOT NULL,
      is_open BOOLEAN NOT NULL DEFAULT TRUE,
      xp BIGINT NOT NULL DEFAULT 0,
      treasury BIGINT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS pantheon_members (
      mid SERIAL,
      player_id UUID PRIMARY KEY,
      pantheon_id INTEGER NOT NULL REFERENCES pantheons(id) ON DELETE CASCADE,
      player_name TEXT NOT NULL,
      class_id TEXT NOT NULL DEFAULT '',
      level INTEGER NOT NULL DEFAULT 1,
      role TEXT NOT NULL DEFAULT 'member',
      contributed BIGINT NOT NULL DEFAULT 0,
      joined_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS pantheon_members_by_pantheon ON pantheon_members (pantheon_id)`;
  await sql`
    CREATE TABLE IF NOT EXISTS pantheon_buildings (
      pantheon_id INTEGER NOT NULL REFERENCES pantheons(id) ON DELETE CASCADE,
      building TEXT NOT NULL,
      level INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (pantheon_id, building)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS pantheon_requests (
      rid SERIAL PRIMARY KEY,
      pantheon_id INTEGER NOT NULL REFERENCES pantheons(id) ON DELETE CASCADE,
      player_id UUID NOT NULL,
      player_name TEXT NOT NULL,
      class_id TEXT NOT NULL DEFAULT '',
      level INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS pantheon_chat (
      id BIGSERIAL PRIMARY KEY,
      pantheon_id INTEGER NOT NULL REFERENCES pantheons(id) ON DELETE CASCADE,
      player_id UUID NOT NULL,
      player_name TEXT NOT NULL,
      body TEXT NOT NULL,
      hidden BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS pantheon_reports (
      id SERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      target TEXT NOT NULL,
      reporter_id UUID NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (kind, target, reporter_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS pantheon_player_state (
      player_id UUID PRIMARY KEY,
      cooldown_until BIGINT NOT NULL DEFAULT 0
    )
  `;
  await sql`ALTER TABLE pantheon_members ADD COLUMN IF NOT EXISTS xp_given BIGINT NOT NULL DEFAULT 0`;
  await sql`
    CREATE TABLE IF NOT EXISTS pantheon_day (
      day TEXT NOT NULL,
      player_id UUID NOT NULL,
      gift BOOLEAN NOT NULL DEFAULT FALSE,
      contributed BIGINT NOT NULL DEFAULT 0,
      PRIMARY KEY (day, player_id)
    )
  `;
  await sql`ALTER TABLE pantheon_day ADD COLUMN IF NOT EXISTS xp BIGINT NOT NULL DEFAULT 0`;
}

export function createSqlStore(sql) {
  const mem = (r) => r && ({
    id: r.id, name: r.name, nameNorm: r.name_norm, emblem: r.emblem, description: r.description,
    leaderId: r.leader_id, open: r.is_open, xp: Number(r.xp), treasury: Number(r.treasury), createdAt: r.created_at,
  });
  const mem2 = (r) => r && ({
    mid: r.mid, playerId: r.player_id, pantheonId: r.pantheon_id, name: r.player_name, classId: r.class_id,
    level: r.level, role: r.role, contributed: Number(r.contributed), xpGiven: Number(r.xp_given || 0), joinedAt: r.joined_at,
  });
  return {
    kind: "sql",
    chatLast: new Map(),
    async playerInfo(id) {
      const rows = await sql`SELECT id, name, class_id, (data->'player'->>'level') AS level FROM players WHERE id = ${id}`;
      if (!rows.length) return null;
      return { id: rows[0].id, name: rows[0].name, classId: rows[0].class_id, level: Math.max(1, Math.min(200, parseInt(rows[0].level, 10) || 1)) };
    },
    async memberOf(playerId) { const r = await sql`SELECT * FROM pantheon_members WHERE player_id = ${playerId}`; return mem2(r[0]) || null; },
    // Записи этого героя и других героев того же аккаунта (у вошедшего игрока id героя может смениться).
    async accountMembers(playerId) {
      const r = await sql`
        SELECT m.* FROM pantheon_members m
        WHERE m.player_id = ${playerId}
           OR m.player_id IN (SELECT p2.id FROM players p2 WHERE p2.user_id IS NOT NULL
                              AND p2.user_id = (SELECT user_id FROM players WHERE id = ${playerId}))`;
      return r.map(mem2);
    },
    async getPantheon(id) { const r = await sql`SELECT * FROM pantheons WHERE id = ${Number(id)}`; return mem(r[0]) || null; },
    async findByName(norm) { const r = await sql`SELECT * FROM pantheons WHERE name_norm = ${norm}`; return mem(r[0]) || null; },
    async createPantheon(rec) {
      const r = await sql`
        INSERT INTO pantheons (name, name_norm, emblem, description, leader_id, is_open)
        VALUES (${rec.name}, ${rec.nameNorm}, ${rec.emblem}, ${rec.description}, ${rec.leaderId}, ${rec.open})
        RETURNING *`;
      return mem(r[0]);
    },
    async updatePantheon(id, patch) {
      const cur = await this.getPantheon(id);
      if (!cur) return null;
      const n = { ...cur, ...patch };
      const r = await sql`
        UPDATE pantheons SET description = ${n.description}, emblem = ${n.emblem}, is_open = ${n.open},
          leader_id = ${n.leaderId}, xp = ${n.xp}, treasury = ${n.treasury}
        WHERE id = ${Number(id)} RETURNING *`;
      return mem(r[0]);
    },
    async deletePantheon(id) { await sql`DELETE FROM pantheons WHERE id = ${Number(id)}`; },
    async listPantheons({ q, limit }) {
      const like = q ? "%" + q.replace(/[%_\\]/g, "") + "%" : "%";
      const r = await sql`SELECT * FROM pantheons WHERE name_norm LIKE ${like} ORDER BY xp DESC, id ASC LIMIT ${limit || 20}`;
      return r.map(mem);
    },
    async rankOf(p) {
      const r = await sql`SELECT COUNT(*)::int AS n FROM pantheons WHERE xp > ${p.xp} OR (xp = ${p.xp} AND id < ${p.id})`;
      return (r[0]?.n || 0) + 1;
    },
    async members(pantheonId) {
      const r = await sql`
        SELECT m.*, p.hero_no AS hno, p.avatar AS av, p.class_id AS av_class, p.data->'player'->>'gender' AS av_gender, p.data->'player'->>'frame' AS av_frame
        FROM pantheon_members m LEFT JOIN players p ON p.id = m.player_id
        WHERE m.pantheon_id = ${Number(pantheonId)}
        ORDER BY CASE m.role WHEN 'leader' THEN 3 WHEN 'elder' THEN 2 ELSE 1 END DESC, m.contributed DESC, m.mid ASC`;
      return r.map((x) => ({ ...mem2(x), hid: x.hno != null ? Number(x.hno) : null, avatar: rowAvatar(x), frame: rowFrame(x) }));
    },
    async memberCount(pantheonId) { const r = await sql`SELECT COUNT(*)::int AS n FROM pantheon_members WHERE pantheon_id = ${Number(pantheonId)}`; return r[0]?.n || 0; },
    async memberByMid(pantheonId, mid) { const r = await sql`SELECT * FROM pantheon_members WHERE pantheon_id = ${Number(pantheonId)} AND mid = ${Number(mid)}`; return mem2(r[0]) || null; },
    async addMember(row) {
      const r = await sql`
        INSERT INTO pantheon_members (player_id, pantheon_id, player_name, class_id, level, role)
        VALUES (${row.playerId}, ${Number(row.pantheonId)}, ${row.name}, ${row.classId || ""}, ${row.level || 1}, ${row.role || "member"})
        RETURNING *`;
      return mem2(r[0]);
    },
    async updateMember(playerId, patch) {
      const cur = await this.memberOf(playerId);
      if (!cur) return null;
      const n = { ...cur, ...patch };
      const r = await sql`
        UPDATE pantheon_members SET role = ${n.role}, contributed = ${n.contributed}, xp_given = ${n.xpGiven || 0}, level = ${n.level}, player_name = ${n.name}
        WHERE player_id = ${playerId} RETURNING *`;
      return mem2(r[0]);
    },
    async removeMember(playerId) { await sql`DELETE FROM pantheon_members WHERE player_id = ${playerId}`; },
    async buildingLevels(pantheonId) {
      const out = {}; for (const b of Object.keys(BUILDINGS)) out[b] = 0;
      const r = await sql`SELECT building, level FROM pantheon_buildings WHERE pantheon_id = ${Number(pantheonId)}`;
      for (const row of r) if (row.building in out) out[row.building] = row.level;
      return out;
    },
    async setBuilding(pantheonId, b, level) {
      await sql`
        INSERT INTO pantheon_buildings (pantheon_id, building, level) VALUES (${Number(pantheonId)}, ${b}, ${level})
        ON CONFLICT (pantheon_id, building) DO UPDATE SET level = ${level}`;
    },
    async addRequest(r) {
      const x = await sql`
        INSERT INTO pantheon_requests (pantheon_id, player_id, player_name, class_id, level)
        VALUES (${Number(r.pantheonId)}, ${r.playerId}, ${r.name}, ${r.classId || ""}, ${r.level || 1}) RETURNING *`;
      return { rid: x[0].rid, pantheonId: x[0].pantheon_id, playerId: x[0].player_id, name: x[0].player_name, classId: x[0].class_id, level: x[0].level };
    },
    async requests(pantheonId) {
      const r = await sql`SELECT * FROM pantheon_requests WHERE pantheon_id = ${Number(pantheonId)} ORDER BY rid ASC`;
      return r.map((x) => ({ rid: x.rid, pantheonId: x.pantheon_id, playerId: x.player_id, name: x.player_name, classId: x.class_id, level: x.level }));
    },
    async requestOf(playerId) {
      const r = await sql`SELECT * FROM pantheon_requests WHERE player_id = ${playerId} LIMIT 1`;
      const x = r[0]; return x ? { rid: x.rid, pantheonId: x.pantheon_id, playerId: x.player_id, name: x.player_name, classId: x.class_id, level: x.level } : null;
    },
    async removeRequestsOf(playerId) { await sql`DELETE FROM pantheon_requests WHERE player_id = ${playerId}`; },
    async removeRequest(rid) { await sql`DELETE FROM pantheon_requests WHERE rid = ${Number(rid)}`; },
    async addChat(row) {
      const r = await sql`
        INSERT INTO pantheon_chat (pantheon_id, player_id, player_name, body)
        VALUES (${Number(row.pantheonId)}, ${row.playerId}, ${row.name}, ${row.text}) RETURNING id, created_at`;
      await sql`
        DELETE FROM pantheon_chat WHERE pantheon_id = ${Number(row.pantheonId)} AND id NOT IN (
          SELECT id FROM pantheon_chat WHERE pantheon_id = ${Number(row.pantheonId)} ORDER BY id DESC LIMIT ${PANTHEON.chatKeep})`;
      return { id: Number(r[0].id), createdAt: r[0].created_at };
    },
    async chat(pantheonId, sinceId) {
      const r = await sql`
        SELECT c.id, c.player_id, c.player_name, c.body, c.created_at, p.hero_no AS hno, p.avatar AS av, p.class_id AS av_class, p.data->'player'->>'gender' AS av_gender, p.data->'player'->>'frame' AS av_frame
        FROM pantheon_chat c LEFT JOIN players p ON p.id = c.player_id
        WHERE c.pantheon_id = ${Number(pantheonId)} AND c.id > ${Number(sinceId) || 0} AND c.hidden = FALSE
        ORDER BY c.id DESC LIMIT ${PANTHEON.chatKeep}`;
      return r.reverse().map((c) => ({ id: Number(c.id), playerId: c.player_id, hid: c.hno != null ? Number(c.hno) : null, name: c.player_name, text: c.body, createdAt: c.created_at, avatar: rowAvatar(c), frame: rowFrame(c) }));
    },
    async chatMessage(id) {
      const r = await sql`SELECT id, pantheon_id, player_id FROM pantheon_chat WHERE id = ${Number(id)}`;
      return r[0] ? { id: Number(r[0].id), pantheonId: r[0].pantheon_id, playerId: r[0].player_id } : null;
    },
    async hideChat(id) { await sql`UPDATE pantheon_chat SET hidden = TRUE WHERE id = ${Number(id)}`; },
    async addReport(r) {
      const ins = await sql`
        INSERT INTO pantheon_reports (kind, target, reporter_id) VALUES (${r.kind}, ${r.target}, ${r.reporterId})
        ON CONFLICT DO NOTHING RETURNING id`;
      const c = await sql`SELECT COUNT(*)::int AS n FROM pantheon_reports WHERE kind = ${r.kind} AND target = ${r.target}`;
      return { duplicate: !ins.length, count: c[0]?.n || 0 };
    },
    async cooldown(playerId) { if (!(PANTHEON.leaveCooldownMs > 0)) return 0; const r = await sql`SELECT cooldown_until FROM pantheon_player_state WHERE player_id = ${playerId}`; return r[0] ? Number(r[0].cooldown_until) : 0; },
    async setCooldown(playerId, until) {
      await sql`INSERT INTO pantheon_player_state (player_id, cooldown_until) VALUES (${playerId}, ${until})
        ON CONFLICT (player_id) DO UPDATE SET cooldown_until = ${until}`;
    },
    async gift(playerId, day) { const r = await sql`SELECT gift FROM pantheon_day WHERE day = ${day} AND player_id = ${playerId}`; return !!(r[0] && r[0].gift); },
    async setGift(playerId, day) {
      await sql`INSERT INTO pantheon_day (day, player_id, gift) VALUES (${day}, ${playerId}, TRUE)
        ON CONFLICT (day, player_id) DO UPDATE SET gift = TRUE`;
    },
    async contributedToday(playerId, day) { const r = await sql`SELECT contributed FROM pantheon_day WHERE day = ${day} AND player_id = ${playerId}`; return r[0] ? Number(r[0].contributed) : 0; },
    async addContribution(playerId, day, amount) {
      await sql`INSERT INTO pantheon_day (day, player_id, contributed) VALUES (${day}, ${playerId}, ${amount})
        ON CONFLICT (day, player_id) DO UPDATE SET contributed = pantheon_day.contributed + ${amount}`;
    },
    async xpToday(playerId, day) { const r = await sql`SELECT xp FROM pantheon_day WHERE day = ${day} AND player_id = ${playerId}`; return r[0] ? Number(r[0].xp) : 0; },
    async addXpToday(playerId, day, amount) {
      await sql`INSERT INTO pantheon_day (day, player_id, xp) VALUES (${day}, ${playerId}, ${amount})
        ON CONFLICT (day, player_id) DO UPDATE SET xp = pantheon_day.xp + ${amount}`;
    },
    async bossDamage(pantheonId) {
      const r = await sql`
        SELECT COALESCE(SUM(h.damage), 0)::bigint AS dmg
        FROM world_boss_hits h
        JOIN pantheon_members m ON m.player_id = h.player_id
        WHERE m.pantheon_id = ${Number(pantheonId)}
          AND h.cycle = (SELECT cycle FROM world_boss_state ORDER BY updated_at DESC LIMIT 1)`;
      return Number(r[0]?.dmg || 0);
    },
  };
}

// ---------- логика ----------

async function viewPantheon(store, p, meMember) {
  const [members, levels, count, rank, boss] = await Promise.all([
    store.members(p.id), store.buildingLevels(p.id), store.memberCount(p.id), store.rankOf(p), store.bossDamage(p.id),
  ]);
  const level = levelFromXp(p.xp);
  const seats = seatsFor(level, levels.council);
  const mine = meMember ? members.find((m) => m.playerId === meMember.playerId) : null;
  const canManage = !!mine && ROLE_RANK[mine.role] >= ROLE_RANK.elder;
  const requests = canManage ? (await store.requests(p.id)).map((r) => ({ rid: r.rid, name: r.name, classId: r.classId, level: r.level })) : [];
  const buildings = {};
  for (const [id, info] of Object.entries(BUILDINGS)) {
    const lv = levels[id] || 0;
    buildings[id] = {
      id, name: info.name, desc: info.desc, level: lv, max: Math.min(PANTHEON.maxBuildingLevel, level),
      cost: lv >= PANTHEON.maxBuildingLevel ? null : upgradeCost(lv),
      canUpgrade: lv < PANTHEON.maxBuildingLevel && lv < level,
    };
  }
  return {
    id: p.id, name: p.name, emblem: p.emblem, description: p.description, open: p.open,
    level, xp: p.xp, nextXp: xpForNextLevel(level), treasury: p.treasury, rank,
    seats, count, bonuses: bonusesFor(levels), buildings, bossDamage: boss,
    members: members.map((m) => ({
      mid: m.mid, hid: m.hid || null, name: m.name, classId: m.classId, avatar: m.avatar || null, frame: m.frame || null, level: m.level, role: m.role, contributed: m.contributed, xpGiven: m.xpGiven || 0,
      me: !!mine && m.playerId === mine.playerId,
    })),
    requests,
    myRole: mine ? mine.role : null,
  };
}

// Пантеон глазами гостя: без казны, заявок и управления
export async function publicPantheon(store, { id, playerId }) {
  const pid = Number(id);
  if (!Number.isInteger(pid) || pid < 1) return fail(400, "bad_pantheon");
  const p = await store.getPantheon(pid);
  if (!p) return fail(404, "no_pantheon");
  const [members, levels, count, rank] = await Promise.all([store.members(p.id), store.buildingLevels(p.id), store.memberCount(p.id), store.rankOf(p)]);
  const level = levelFromXp(p.xp);
  const mine = playerId ? await store.memberOf(playerId) : null;
  const pending = playerId ? await store.requestOf(playerId) : null;
  return {
    ok: true,
    pantheon: {
      id: p.id, name: p.name, emblem: p.emblem, description: p.description, open: p.open,
      level, xp: p.xp, rank, count, seats: seatsFor(level, levels.council), bonuses: bonusesFor(levels),
      buildings: Object.fromEntries(Object.entries(BUILDINGS).map(([bid, info]) => [bid, { name: info.name, level: levels[bid] || 0 }])),
      members: members.map((m) => ({ hid: m.hid || null, name: m.name, classId: m.classId, avatar: m.avatar || null, frame: m.frame || null, level: m.level, role: m.role })),
      mine: !!mine && Number(mine.pantheonId) === p.id,
      inOther: !!mine && Number(mine.pantheonId) !== p.id,
      pending: !!pending && Number(pending.pantheonId) === p.id,
    },
  };
}

function summary(p, count, levels) {
  const level = levelFromXp(p.xp);
  return { id: p.id, name: p.name, emblem: p.emblem, description: p.description, open: p.open, level, xp: p.xp, count, seats: seatsFor(level, levels.council) };
}

export async function getState(store, { playerId, now }) {
  const t = now || new Date();
  const out = { ok: true, config: configPayload() };
  if (!playerId) return out;
  const member = await store.memberOf(playerId);
  if (member) {
    const info = await store.playerInfo(playerId);
    if (info && (info.level !== member.level || info.name !== member.name)) {
      await store.updateMember(playerId, { level: info.level, name: info.name });
      member.level = info.level; member.name = info.name;
    }
    const p = await store.getPantheon(member.pantheonId);
    if (p) {
      const day = jerusalemDay(t);
      out.me = await viewPantheon(store, p, member);
      out.giftClaimed = await store.gift(playerId, day);
      out.contributedToday = await store.contributedToday(playerId, day);
      return out;
    }
  }
  const req = await store.requestOf(playerId);
  if (req) {
    const p = await store.getPantheon(req.pantheonId);
    out.pendingRequest = p ? { pantheonId: p.id, name: p.name } : null;
  }
  const until = await store.cooldown(playerId);
  if (until > t.getTime()) out.cooldownUntil = until;
  return out;
}

export function configPayload() {
  return {
    createCostEtherit: PANTHEON.createCostEtherit,
    baseSeats: PANTHEON.baseSeats,
    maxSeats: PANTHEON.maxSeats,
    nameMin: PANTHEON.nameMin,
    nameMax: PANTHEON.nameMax,
    descMax: PANTHEON.descMax,
    chatMax: PANTHEON.chatMax,
    contributeMin: PANTHEON.contributeMin,
    contributeMax: PANTHEON.contributeMax,
    contributeDayMax: PANTHEON.contributeDayMax,
    xpDayMax: PANTHEON.xpDayMax,
    emblems: PANTHEON.emblems,
    buildings: BUILDINGS,
  };
}

export async function listPantheons(store, { q, limit }) {
  const query = normalizeName(q || "");
  const rows = await store.listPantheons({ q: query, limit: Math.min(50, Math.max(1, limit || 20)) });
  const out = [];
  let rank = 0;
  for (const p of rows) {
    rank += 1;
    const [count, levels] = await Promise.all([store.memberCount(p.id), store.buildingLevels(p.id)]);
    out.push({ ...summary(p, count, levels), rank: query ? undefined : rank });
  }
  return { ok: true, pantheons: out };
}

async function needHero(store, playerId) {
  if (!playerId) return { err: fail(400, "need_player") };
  const info = await store.playerInfo(playerId);
  if (!info) return { err: fail(404, "unknown_player") };
  return { info };
}

export async function createPantheon(store, { playerId, name, emblem, description, open, now }) {
  const t = now || new Date();
  const { info, err } = await needHero(store, playerId);
  if (err) return err;
  if (await store.memberOf(playerId)) return fail(409, "already_member");
  const until = await store.cooldown(playerId);
  if (until > t.getTime()) return fail(429, "cooldown", { cooldownUntil: until });
  const cleaned = cleanPantheonName(name);
  if (!cleaned.ok) return fail(400, cleaned.error);
  const norm = normalizeName(cleaned.name);
  if (await store.findByName(norm)) return fail(409, "name_taken");
  const desc = cleanText(description, PANTHEON.descMax);
  if (hasBadWords(desc)) return fail(400, "bad_description");
  const emb = PANTHEON.emblems.includes(emblem) ? emblem : PANTHEON.emblems[0];
  const p = await store.createPantheon({ name: cleaned.name, nameNorm: norm, emblem: emb, description: desc, leaderId: playerId, open: open !== false });
  await store.addMember({ playerId, pantheonId: p.id, name: info.name, classId: info.classId, level: info.level, role: "leader" });
  await store.removeRequestsOf(playerId);
  return { ok: true, cost: { etherit: PANTHEON.createCostEtherit }, state: await getState(store, { playerId, now: t }) };
}

export async function joinPantheon(store, { playerId, pantheonId, now }) {
  const t = now || new Date();
  const { info, err } = await needHero(store, playerId);
  if (err) return err;
  if (await store.memberOf(playerId)) return fail(409, "already_member");
  const until = await store.cooldown(playerId);
  if (until > t.getTime()) return fail(429, "cooldown", { cooldownUntil: until });
  const p = await store.getPantheon(pantheonId);
  if (!p) return fail(404, "no_pantheon");
  const levels = await store.buildingLevels(p.id);
  const seats = seatsFor(levelFromXp(p.xp), levels.council);
  if (!p.open) {
    if (await store.requestOf(playerId)) await store.removeRequestsOf(playerId);
    await store.addRequest({ pantheonId: p.id, playerId, name: info.name, classId: info.classId, level: info.level });
    return { ok: true, requested: true, state: await getState(store, { playerId, now: t }) };
  }
  if ((await store.memberCount(p.id)) >= seats) return fail(409, "full");
  await store.addMember({ playerId, pantheonId: p.id, name: info.name, classId: info.classId, level: info.level, role: "member" });
  await store.removeRequestsOf(playerId);
  return { ok: true, joined: true, state: await getState(store, { playerId, now: t }) };
}

export async function cancelRequest(store, { playerId }) {
  if (!playerId) return fail(400, "need_player");
  await store.removeRequestsOf(playerId);
  return { ok: true };
}

export async function leavePantheon(store, { playerId, now }) {
  const t = now || new Date();
  if (!playerId) return fail(400, "need_player");
  const m = await store.memberOf(playerId);
  if (!m) return fail(404, "not_member");
  const count = await store.memberCount(m.pantheonId);
  if (m.role === "leader") {
    if (count > 1) return fail(409, "leader_must_transfer");
    await store.deletePantheon(m.pantheonId);
  } else {
    await store.removeMember(playerId);
  }
  await store.setCooldown(playerId, t.getTime() + PANTHEON.leaveCooldownMs);
  return { ok: true };
}

async function actingMember(store, playerId, minRole) {
  if (!playerId) return { err: fail(400, "need_player") };
  const me = await store.memberOf(playerId);
  if (!me) return { err: fail(404, "not_member") };
  if (ROLE_RANK[me.role] < ROLE_RANK[minRole || "member"]) return { err: fail(403, "forbidden") };
  const p = await store.getPantheon(me.pantheonId);
  if (!p) return { err: fail(404, "no_pantheon") };
  return { me, p };
}

export async function handleRequest(store, { playerId, rid, accept, now }) {
  const t = now || new Date();
  const { me, p, err } = await actingMember(store, playerId, "elder");
  if (err) return err;
  const req = (await store.requests(p.id)).find((r) => r.rid === Number(rid));
  if (!req) return fail(404, "no_request");
  if (!accept) {
    await store.removeRequest(req.rid);
    return { ok: true, state: await getState(store, { playerId, now: t }) };
  }
  const levels = await store.buildingLevels(p.id);
  if ((await store.memberCount(p.id)) >= seatsFor(levelFromXp(p.xp), levels.council)) return fail(409, "full");
  if (await store.memberOf(req.playerId)) {
    await store.removeRequest(req.rid);
    return fail(409, "already_member_elsewhere");
  }
  const info = (await store.playerInfo(req.playerId)) || {};
  await store.addMember({ playerId: req.playerId, pantheonId: p.id, name: info.name || req.name, classId: info.classId || req.classId, level: info.level || req.level, role: "member" });
  await store.removeRequestsOf(req.playerId);
  return { ok: true, state: await getState(store, { playerId, now: t }) };
}

export async function manageMember(store, { playerId, action, mid, now }) {
  const t = now || new Date();
  const { me, p, err } = await actingMember(store, playerId, "elder");
  if (err) return err;
  const target = await store.memberByMid(p.id, mid);
  if (!target) return fail(404, "no_member");
  if (target.playerId === playerId) return fail(400, "self");
  if (action === "kick") {
    if (ROLE_RANK[target.role] >= ROLE_RANK[me.role]) return fail(403, "forbidden");
    await store.removeMember(target.playerId);
    await store.setCooldown(target.playerId, t.getTime() + PANTHEON.leaveCooldownMs);
  } else if (action === "promote" || action === "demote" || action === "transfer") {
    if (me.role !== "leader") return fail(403, "forbidden");
    if (action === "promote") await store.updateMember(target.playerId, { role: "elder" });
    else if (action === "demote") await store.updateMember(target.playerId, { role: "member" });
    else {
      await store.updateMember(target.playerId, { role: "leader" });
      await store.updateMember(playerId, { role: "elder" });
      await store.updatePantheon(p.id, { leaderId: target.playerId });
    }
  } else {
    return fail(400, "bad_action");
  }
  return { ok: true, state: await getState(store, { playerId, now: t }) };
}

export async function updateSettings(store, { playerId, description, open, emblem, now }) {
  const { p, err } = await actingMember(store, playerId, "elder");
  if (err) return err;
  const patch = {};
  if (description !== undefined) {
    const d = cleanText(description, PANTHEON.descMax);
    if (hasBadWords(d)) return fail(400, "bad_description");
    patch.description = d;
  }
  if (open !== undefined) patch.open = !!open;
  if (emblem !== undefined && PANTHEON.emblems.includes(emblem)) patch.emblem = emblem;
  await store.updatePantheon(p.id, patch);
  return { ok: true, state: await getState(store, { playerId, now }) };
}

export async function contribute(store, { playerId, amount, now }) {
  const t = now || new Date();
  const { me, p, err } = await actingMember(store, playerId, "member");
  if (err) return err;
  const gold = Math.floor(Number(amount));
  if (!Number.isFinite(gold) || gold < PANTHEON.contributeMin) return fail(400, "amount_too_small");
  if (gold > PANTHEON.contributeMax) return fail(400, "amount_too_large");
  const day = jerusalemDay(t);
  const today = await store.contributedToday(playerId, day);
  if (today + gold > PANTHEON.contributeDayMax) return fail(429, "day_limit", { left: Math.max(0, PANTHEON.contributeDayMax - today) });
  await store.addContribution(playerId, day, gold);
  await store.updatePantheon(p.id, { treasury: p.treasury + gold });
  await store.updateMember(playerId, { contributed: me.contributed + gold });
  return { ok: true, gold, state: await getState(store, { playerId, now: t }) };
}

export async function addHeroXp(store, { playerId, amount, now }) {
  const t = now || new Date();
  const { me, p, err } = await actingMember(store, playerId, "member");
  if (err) return err;
  const requested = Math.floor(Number(amount));
  if (!Number.isFinite(requested) || requested < 1) return fail(400, "bad_amount");
  const xp = Math.min(requested, PANTHEON.xpPerRequestMax);
  const day = jerusalemDay(t);
  const today = await store.xpToday(playerId, day);
  const left = Math.max(0, PANTHEON.xpDayMax - today);
  const add = Math.min(xp, left);
  if (add < 1) return { ok: true, added: 0, capped: true };
  await store.addXpToday(playerId, day, add);
  const fresh = (await store.getPantheon(p.id)) || p;
  await store.updatePantheon(p.id, { xp: fresh.xp + add });
  await store.updateMember(playerId, { xpGiven: (me.xpGiven || 0) + add });
  return { ok: true, added: add, capped: add < requested };
}

export async function upgradeBuilding(store, { playerId, building, now }) {
  const t = now || new Date();
  const { p, err } = await actingMember(store, playerId, "elder");
  if (err) return err;
  if (!BUILDINGS[building]) return fail(400, "bad_building");
  const levels = await store.buildingLevels(p.id);
  const cur = levels[building] || 0;
  const pl = levelFromXp(p.xp);
  if (cur >= PANTHEON.maxBuildingLevel) return fail(409, "max_level");
  if (cur >= pl) return fail(409, "pantheon_level_low");
  const cost = upgradeCost(cur);
  if (p.treasury < cost) return fail(409, "not_enough", { cost, treasury: p.treasury });
  await store.updatePantheon(p.id, { treasury: p.treasury - cost });
  await store.setBuilding(p.id, building, cur + 1);
  return { ok: true, state: await getState(store, { playerId, now: t }) };
}

export async function claimGift(store, { playerId, now }) {
  const t = now || new Date();
  const { p, err } = await actingMember(store, playerId, "member");
  if (err) return err;
  const day = jerusalemDay(t);
  if (await store.gift(playerId, day)) return fail(409, "already_claimed");
  const levels = await store.buildingLevels(p.id);
  const gold = bonusesFor(levels).giftGold;
  await store.setGift(playerId, day);
  return { ok: true, gold, state: await getState(store, { playerId, now: t }) };
}

export async function getChat(store, { playerId, since }) {
  const { me, err } = await actingMember(store, playerId, "member");
  if (err) return err;
  const rows = await store.chat(me.pantheonId, Number(since) || 0);
  return { ok: true, removed: removedList("p" + me.pantheonId), messages: rows.map((c) => ({ id: c.id, hid: c.hid || null, name: c.name, avatar: c.avatar || null, frame: c.frame || null, text: c.text, mine: c.playerId === playerId, at: c.createdAt })) };
}

// админ убирает сообщение из чата любого Пантеона
export async function deleteChat(store, { admin, target }) {
  if (!admin) return fail(403, "forbidden");
  const msg = await store.chatMessage(target);
  if (!msg) return fail(404, "no_message");
  await store.hideChat(msg.id);
  markRemoved("p" + msg.pantheonId, msg.id);
  return { ok: true };
}

export async function postChat(store, { playerId, text, now }) {
  const t = now || new Date();
  const { me, err } = await actingMember(store, playerId, "member");
  if (err) return err;
  const clean = cleanText(text, PANTHEON.chatMax);
  if (!clean) return fail(400, "empty");
  const last = store.chatLast.get(playerId) || 0;
  if (t.getTime() - last < PANTHEON.chatGapMs) return fail(429, "too_fast");
  const shown = chatText(clean);
  store.chatLast.set(playerId, t.getTime());
  const row = await store.addChat({ pantheonId: me.pantheonId, playerId, name: me.name, text: shown });
  return { ok: true, id: row.id };
}

export async function report(store, { playerId, kind, target }) {
  if (!playerId) return fail(400, "need_player");
  if (kind === "chat") {
    const msg = await store.chatMessage(target);
    if (!msg) return fail(404, "no_message");
    const me = await store.memberOf(playerId);
    if (!me || me.pantheonId !== msg.pantheonId) return fail(403, "forbidden");
    const r = await store.addReport({ kind, target: String(msg.id), reporterId: playerId });
    if (r.count >= PANTHEON.reportHideAt) { await store.hideChat(msg.id); markRemoved("p" + msg.pantheonId, msg.id); }
    return { ok: true, duplicate: r.duplicate };
  }
  if (kind === "name") {
    const p = await store.getPantheon(target);
    if (!p) return fail(404, "no_pantheon");
    const r = await store.addReport({ kind, target: String(p.id), reporterId: playerId });
    return { ok: true, duplicate: r.duplicate };
  }
  return fail(400, "bad_kind");
}

export async function damageBonusPct(store, playerId) {
  if (!playerId) return 0;
  const m = await store.memberOf(playerId);
  if (!m) return 0;
  return bonusesFor(await store.buildingLevels(m.pantheonId)).bossDamagePct;
}

export async function perkPct(store, playerId) {
  if (!playerId) return { xpGoldPct: 0, bossDamagePct: 0 };
  const m = await store.memberOf(playerId);
  if (!m) return { xpGoldPct: 0, bossDamagePct: 0 };
  const b = bonusesFor(await store.buildingLevels(m.pantheonId));
  return { xpGoldPct: b.xpGoldPct, bossDamagePct: b.bossDamagePct };
}

// ---------- HTTP ----------

export async function handlePantheon(req, res, ctx) {
  const { method, reqPath, url, send, readBody, bearerToken, sql, isUuid, getSessionUser, playerIdForUser, clientIp, allowWrite } = ctx;
  const store = ctx.store || (sql ? createSqlStore(sql) : createMemoryStore());
  const route = reqPath.replace(/\/+$/, "");
  const now = new Date();
  const resolveId = async (candidate) => {
    const hero = await resolveHero(ctx, req, candidate);
    return hero.viaSession ? settleAccount(store, hero.id) : hero.id;
  };
  const reply = (result) => send(req, res, result.ok ? 200 : (result.status || 400), result);

  if (method === "GET") {
    const qid = url.searchParams.get("playerId");
    if (route === "/api/pantheon") return reply(await getState(store, { playerId: await resolveId(qid), now }));
    if (route === "/api/pantheon/view") return reply(await publicPantheon(store, { id: url.searchParams.get("id"), playerId: await resolveId(qid) }));
    if (route === "/api/pantheon/list") return reply(await listPantheons(store, { q: url.searchParams.get("q"), limit: Number(url.searchParams.get("limit")) || 20 }));
    if (route === "/api/pantheon/chat") return reply(await getChat(store, { playerId: await resolveId(qid), since: url.searchParams.get("since") }));
    return send(req, res, 404, { error: "Not found" });
  }
  if (method !== "POST") return send(req, res, 404, { error: "Not found" });
  if (allowWrite && !allowWrite(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
  const body = (await readBody(req)) || {};
  const playerId = await resolveId(body.playerId);
  // действия одного героя и одного Пантеона идут по очереди: казну и подарки нельзя взять дважды
  const mine = playerId ? await store.memberOf(playerId) : null;
  const house = mine ? mine.pantheonId : (Number(body.pantheonId) || 0);
  return withLock("hero:" + playerId, () => withLock("pantheon:" + house, () => runPantheonAction(route, { req, ctx, store, body, playerId, now, reply, send, res })));
}

async function runPantheonAction(route, { req, ctx, store, body, playerId, now, reply, send, res }) {
  switch (route) {
    case "/api/pantheon/create": {
      // Эфирит за основание списывает сервер (у героев с кошельком)
      const purse = ctx.sql && playerId ? await walletBalance(ctx.sql, playerId) : null;
      if (purse !== null && purse < PANTHEON.createCostEtherit) return reply(fail(409, "no_ether"));
      const r = await createPantheon(store, { ...body, playerId, now });
      if (r.ok && purse !== null) await etherMove(ctx.sql, playerId, "pantheon:" + now.getTime(), "pantheon", -PANTHEON.createCostEtherit);
      return reply(r);
    }
    case "/api/pantheon/join": return reply(await joinPantheon(store, { playerId, pantheonId: body.pantheonId, now }));
    case "/api/pantheon/cancel": return reply(await cancelRequest(store, { playerId }));
    case "/api/pantheon/leave": return reply(await leavePantheon(store, { playerId, now }));
    case "/api/pantheon/request": return reply(await handleRequest(store, { playerId, rid: body.rid, accept: !!body.accept, now }));
    case "/api/pantheon/manage": return reply(await manageMember(store, { playerId, action: body.action, mid: body.mid, now }));
    case "/api/pantheon/settings": return reply(await updateSettings(store, { playerId, description: body.description, open: body.open, emblem: body.emblem, now }));
    case "/api/pantheon/contribute": return reply(await contribute(store, { playerId, amount: body.amount, now }));
    case "/api/pantheon/xp": return reply(await addHeroXp(store, { playerId, amount: body.amount, now }));
    case "/api/pantheon/upgrade": return reply(await upgradeBuilding(store, { playerId, building: body.building, now }));
    case "/api/pantheon/gift": return reply(await claimGift(store, { playerId, now }));
    case "/api/pantheon/chat": return reply(await postChat(store, { playerId, text: body.text, now }));
    case "/api/pantheon/chat/delete": return reply(await deleteChat(store, { admin: await isAdminRequest(ctx, req), target: body.target }));
    case "/api/pantheon/report": return reply(await report(store, { playerId, kind: body.kind, target: body.target }));
    default: return send(req, res, 404, { error: "Not found" });
  }
}
