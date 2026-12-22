// Общение между игроками: публичный профиль героя, друзья и почта.
// Герой виден другим по публичному номеру hid (players.hero_no), а не по секретному playerId.
import { resolveHero } from "./identity.js";
import { rowAvatar, rowFrame, playerAvatar, playerFrame, resolveAvatar } from "./avatars.js";
import { chatText, hasSlurs } from "./pantheon.js";
import { heroMight } from "./anticheat.js";

export const SOCIAL = {
  friendsMax: 100,
  findLimit: 12,
  mailDays: 7,
  mailBoxMax: 100,
  mailSendDay: 300,
  mailBurst: 8,
  dialogMax: 200,
  subjectMax: 60,
  bodyMax: 600,
  lootItemsMax: 40,
  lootMailsHour: 30,
  onlineMs: 5 * 60 * 1000,
};

const DAY_MS = 24 * 60 * 60 * 1000;
const SLOTS = new Set(["helm", "amulet", "shoulders", "chest", "gloves", "belt", "legs", "boots", "mainhand", "offhand"]);
const RARITIES = new Set(["common", "uncommon", "rare", "epic", "legendary", "mythic"]);
const STAT_KEYS = ["power", "vitality", "maxHealth", "maxEnergy", "accuracy", "speed", "will", "crit"];

function fail(status, error, extra) {
  return { ok: false, status, error, ...(extra || {}) };
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function cleanSubject(raw) {
  return String(raw == null ? "" : raw).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, SOCIAL.subjectMax);
}

// в письме сохраняем переносы строк (не больше двух подряд)
export function cleanBody(raw) {
  return String(raw == null ? "" : raw)
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, SOCIAL.bodyMax);
}

// одна вещь из рюкзака: только запись каталога предметов, без лишнего
const WORD = /^[\w.:-]{1,40}$/;

// Вещь для чужого профиля: запись пришла из чужого сохранения, наружу отдаём только проверенные поля.
export function cleanShownItem(id, rec) {
  if (typeof id !== "string" || !WORD.test(id)) return null;
  if (!rec || typeof rec !== "object") return { id, rec: null };
  if (rec.base === undefined) {
    const c = cleanLootItem({ id: "h_shown", rec });
    return c ? { id, rec: c.rec } : { id, rec: null };
  }
  if (typeof rec.base !== "string" || !WORD.test(rec.base)) return { id, rec: null };
  const out = { base: rec.base, r: RARITIES.has(rec.r) ? rec.r : "common", l: Math.max(1, Math.min(300, Math.trunc(num(rec.l)) || 1)), p: Math.max(0, Math.min(30, Math.trunc(num(rec.p)))) };
  if (rec.b && typeof rec.b === "object") {
    out.b = {};
    for (const [k, v] of Object.entries(rec.b)) if (/^[a-zA-Z]{1,20}$/.test(k) && Number.isFinite(Number(v))) out.b[k] = Number(v);
  }
  return { id, rec: out };
}

export function cleanLootItem(it) {
  if (!it || typeof it !== "object") return null;
  const id = String(it.id || "");
  if (!/^h_[a-z0-9]{4,24}$/.test(id)) return null;
  const rec = it.rec;
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return null;
  if (rec.base !== undefined) return null;
  if (!SLOTS.has(rec.s) || !RARITIES.has(rec.r || "common")) return null;
  const l = Math.trunc(num(rec.l));
  if (l < 1 || l > 300) return null;
  const out = { s: rec.s, r: rec.r || "common", l, b: {}, p: Math.max(0, Math.min(30, Math.trunc(num(rec.p)))) };
  if (rec.b && typeof rec.b === "object") {
    for (const [k, v] of Object.entries(rec.b)) {
      if (!/^[a-zA-Z]{1,20}$/.test(k) || !Number.isFinite(Number(v))) continue;
      out.b[k] = Number(v);
    }
  }
  if (WORD.test(rec.z || "")) out.z = rec.z;
  if (WORD.test(rec.k || "")) out.k = rec.k;
  if (rec.c === 1 || rec.c === 2) out.c = rec.c;
  if (Number.isInteger(rec.d) && rec.d >= 0 && rec.d <= 5) out.d = rec.d;
  if (Array.isArray(rec.j)) out.j = rec.j.slice(0, 5).map((g) => (typeof g === "string" && WORD.test(g) ? g : null));
  if (rec.h) out.h = 1;
  return { id, rec: out };
}

function heroCard(h) {
  if (!h) return null;
  return {
    hid: h.hid, name: h.name, classId: h.classId, level: h.level || 1, rank: h.rank || "Искра",
    avatar: h.avatar || null, frame: h.frame || null,
    online: !!(h.updatedAt && Date.now() - new Date(h.updatedAt).getTime() < SOCIAL.onlineMs),
  };
}

// ---------------- профиль ----------------

export async function heroProfile(store, { hid, playerId }) {
  const h = Number(hid);
  if (!Number.isInteger(h) || h < 1) return fail(400, "bad_hero");
  const row = await store.heroByHid(h);
  if (!row || row.bannedAt) return fail(404, "no_hero");
  const p = (row.data && row.data.player) || {};
  const cat = (row.data && row.data.itemCatalog) || {};
  const equipment = {};
  const eq = p.equipment && typeof p.equipment === "object" ? p.equipment : {};
  for (const [slot, id] of Object.entries(eq)) {
    if (!id || typeof id !== "string") continue;
    if (!SLOTS.has(slot)) continue;
    const shown = cleanShownItem(id, Object.prototype.hasOwnProperty.call(cat, id) ? cat[id] : null);
    if (shown) equipment[slot] = shown;
  }
  const stats = {};
  for (const k of STAT_KEYS) stats[k] = num(p[k]);
  const pantheon = await store.pantheonOf(row.id);
  let relation = null;
  if (playerId) {
    if (playerId === row.id) relation = "self";
    else relation = await relationOf(store, playerId, row.id);
  }
  return {
    ok: true,
    hero: {
      ...heroCard({ ...row, level: num(p.level) || 1, rank: p.rank }),
      gender: p.gender === "female" ? "female" : "male",
      might: Math.round(heroMight(p)),
      stats,
      equipment,
      pantheon,
      lastSeen: row.updatedAt || null,
    },
    relation,
  };
}

export async function findHeroes(store, { q }) {
  const query = String(q || "").trim().slice(0, 20);
  if (/^#?\d{1,10}$/.test(query)) {
    const row = await store.heroByHid(Number(query.replace("#", "")));
    return { ok: true, heroes: row && !row.bannedAt ? [heroCard({ ...row, level: num(row.data && row.data.player && row.data.player.level) || 1, rank: row.data && row.data.player && row.data.player.rank })] : [] };
  }
  if (query.length < 2) return { ok: true, heroes: [] };
  const rows = await store.findHeroes(query, SOCIAL.findLimit);
  return { ok: true, heroes: rows.map(heroCard) };
}

// ---------------- друзья ----------------

async function relationOf(store, me, other) {
  const a = await store.friendRow(me, other);
  if (a && a.status === "accepted") return "friend";
  const b = await store.friendRow(other, me);
  if (b && b.status === "accepted") return "friend";
  if (a) return "out";
  if (b) return "in";
  return null;
}

async function needMe(store, playerId) {
  if (!playerId) return { err: fail(400, "need_player") };
  const me = await store.heroById(playerId);
  if (!me) return { err: fail(404, "unknown_player") };
  if (me.bannedAt) return { err: fail(403, "banned") };
  return { me };
}

export async function friendsList(store, { playerId }) {
  const { me, err } = await needMe(store, playerId);
  if (err) return err;
  const rows = await store.friendsOf(me.id);
  const friends = [];
  const incoming = [];
  const outgoing = [];
  for (const r of rows) {
    const card = heroCard(r.hero);
    if (!card) continue;
    if (r.status === "accepted") friends.push(card);
    else if (r.from === me.id) outgoing.push(card);
    else incoming.push(card);
  }
  friends.sort((x, y) => (y.online - x.online) || (y.level - x.level) || x.name.localeCompare(y.name));
  return { ok: true, friends, incoming, outgoing, max: SOCIAL.friendsMax };
}

export async function friendAction(store, { playerId, hid, action }) {
  const { me, err } = await needMe(store, playerId);
  if (err) return err;
  const other = await store.heroByHid(Number(hid));
  if (!other || other.bannedAt) return fail(404, "no_hero");
  if (other.id === me.id) return fail(400, "self");
  const mine = await store.friendRow(me.id, other.id);
  const theirs = await store.friendRow(other.id, me.id);
  if (action === "add" || action === "accept") {
    if ((mine && mine.status === "accepted") || (theirs && theirs.status === "accepted")) return { ok: true, relation: "friend" };
    if (theirs) {
      // встречная заявка: просто дружим
      if ((await store.friendCount(me.id)) >= SOCIAL.friendsMax) return fail(409, "friends_full");
      await store.setFriend(other.id, me.id, "accepted");
      if (mine) await store.deleteFriend(me.id, other.id);
      return { ok: true, relation: "friend" };
    }
    if (action === "accept") return fail(404, "no_request");
    if (mine) return { ok: true, relation: "out" };
    if ((await store.friendCount(me.id)) >= SOCIAL.friendsMax) return fail(409, "friends_full");
    if ((await store.friendCount(other.id)) >= SOCIAL.friendsMax) return fail(409, "their_friends_full");
    await store.setFriend(me.id, other.id, "pending");
    return { ok: true, relation: "out" };
  }
  if (action === "decline" || action === "remove" || action === "cancel") {
    if (mine) await store.deleteFriend(me.id, other.id);
    if (theirs) await store.deleteFriend(other.id, me.id);
    return { ok: true, relation: null };
  }
  return fail(400, "bad_action");
}

// ---------------- почта ----------------

function mailView(m) {
  return {
    id: m.id, kind: m.kind, from: m.fromName, fromHid: m.fromHid || null,
    subject: m.subject, body: m.body, items: m.items || [],
    at: m.createdAt, expires: m.expiresAt, read: !!m.readAt, claimed: !!m.claimedAt,
  };
}

export async function mailList(store, { playerId, now }) {
  const { me, err } = await needMe(store, playerId);
  if (err) return err;
  const rows = await store.mailList(me.id, now || new Date());
  // переписка с игроками живёт в диалогах, здесь только посылки и системные письма
  const letters = rows.filter((m) => m.kind !== "player").map(mailView);
  return { ok: true, letters, unread: letters.filter((m) => !m.read || (m.items.length && !m.claimed)).length, days: SOCIAL.mailDays };
}

// ---------------- переписка как в мессенджере ----------------

export async function dialogs(store, { playerId, now }) {
  const t = now || new Date();
  const { me, err } = await needMe(store, playerId);
  if (err) return err;
  const rows = await store.dialogRows(me.id, t);
  const byOther = new Map();
  for (const m of rows) {
    const mine = m.fromId === me.id;
    const other = mine ? m.toId : m.fromId;
    if (!other) continue;
    let d = byOther.get(other);
    if (!d) {
      d = { other, last: { text: m.body, at: m.createdAt, mine, read: !!m.readAt }, unread: 0 };
      byOther.set(other, d);
    }
    if (!mine && !m.readAt) d.unread += 1;
  }
  const list = [];
  for (const d of byOther.values()) {
    const h = await store.heroById(d.other);
    if (!h || !h.hid) continue;
    list.push({ hero: heroCard(h), last: d.last, unread: d.unread });
  }
  const parcels = (await store.mailList(me.id, t)).filter((m) => m.kind !== "player");
  return {
    ok: true,
    dialogs: list,
    parcels: { count: parcels.length, fresh: parcels.filter((m) => !m.readAt || (m.items.length && !m.claimedAt)).length, last: parcels[0] ? { text: parcels[0].subject, at: parcels[0].createdAt } : null },
    days: SOCIAL.mailDays,
  };
}

export async function dialog(store, { playerId, hid, now }) {
  const t = now || new Date();
  const { me, err } = await needMe(store, playerId);
  if (err) return err;
  const other = await store.heroByHid(Number(hid));
  if (!other) return fail(404, "no_hero");
  const rows = await store.dialogWith(me.id, other.id, t, SOCIAL.dialogMax);
  if (rows.some((m) => m.toId === me.id && !m.readAt)) await store.dialogMarkRead(me.id, other.id);
  const relation = other.id === me.id ? "self" : await relationOf(store, me.id, other.id);
  return {
    ok: true,
    hero: other.bannedAt ? null : heroCard(other),
    relation,
    messages: rows.map((m) => ({ id: m.id, mine: m.fromId === me.id, text: m.body, at: m.createdAt, read: !!m.readAt || m.toId === me.id })),
    days: SOCIAL.mailDays,
  };
}

export async function badges(store, { playerId, now }) {
  if (!playerId) return { ok: true, mail: 0, friends: 0 };
  const [mail, friends] = await Promise.all([store.mailUnread(playerId, now || new Date()), store.incomingCount(playerId)]);
  return { ok: true, mail, friends };
}

export async function sendMail(store, { playerId, to, subject, body, now }) {
  const t = now || new Date();
  const { me, err } = await needMe(store, playerId);
  if (err) return err;
  const subj = cleanSubject(subject) || "Без темы";
  const text = cleanBody(body);
  if (!text) return fail(400, "empty");
  if (hasSlurs(subj) || hasSlurs(text)) return fail(400, "bad_words");
  let target = null;
  const raw = String(to == null ? "" : to).trim();
  if (/^#?\d{1,10}$/.test(raw)) target = await store.heroByHid(Number(raw.replace("#", "")));
  if (!target && raw) target = await store.heroByName(raw.slice(0, 24));
  if (!target || target.bannedAt) return fail(404, "no_hero");
  if (target.id === me.id) return fail(400, "self");
  if ((await store.mailSentSince(me.id, new Date(t.getTime() - DAY_MS))) >= SOCIAL.mailSendDay) return fail(429, "day_limit");
  if ((await store.mailSentSince(me.id, new Date(t.getTime() - 30 * 1000))) >= SOCIAL.mailBurst) return fail(429, "too_fast");
  const msg = {
    toId: target.id, fromId: me.id, fromName: me.name, kind: "player",
    subject: subj, body: chatText(text), items: [], createdAt: t, expiresAt: new Date(t.getTime() + SOCIAL.mailDays * DAY_MS),
  };
  const id = await store.mailAdd(msg);
  return { ok: true, to: target.name, hid: target.hid, message: { id: id || null, mine: true, text: msg.body, at: t, read: false } };
}

// вещи, которые не влезли в рюкзак, герой отправляет сам себе
export async function lootMail(store, { playerId, items, source, now }) {
  const t = now || new Date();
  const { me, err } = await needMe(store, playerId);
  if (err) return err;
  if (!Array.isArray(items) || !items.length) return fail(400, "empty");
  const clean = [];
  const seen = new Set();
  for (const it of items.slice(0, SOCIAL.lootItemsMax)) {
    const c = cleanLootItem(it);
    if (c && !seen.has(c.id)) { seen.add(c.id); clean.push(c); }
  }
  if (!clean.length) return fail(400, "bad_items");
  if ((await store.lootSince(me.id, new Date(t.getTime() - 60 * 60 * 1000))) >= SOCIAL.lootMailsHour) return fail(429, "too_many");
  const from = { hunt: "Охота", dungeon: "Подземелья", boss: "Мировой босс", forge: "Кузница" }[source] || "Добыча";
  const n = clean.length;
  const word = n % 10 === 1 && n % 100 !== 11 ? "вещь" : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "вещи" : "вещей");
  await store.mailAdd({
    toId: me.id, fromId: null, fromName: from, kind: "loot",
    subject: "Не поместилось в рюкзак: " + n + " " + word,
    body: "Рюкзак был полон, поэтому добыча пришла сюда. Освободите место и заберите её, пока письмо не сгорело.",
    items: clean, createdAt: t, expiresAt: new Date(t.getTime() + SOCIAL.mailDays * DAY_MS),
  });
  return { ok: true, count: n };
}

export async function mailRead(store, { playerId, id }) {
  const { me, err } = await needMe(store, playerId);
  if (err) return err;
  await store.mailMarkRead(me.id, Number(id));
  return { ok: true };
}

export async function mailClaim(store, { playerId, id, now }) {
  const { me, err } = await needMe(store, playerId);
  if (err) return err;
  const items = await store.mailClaim(me.id, Number(id), now || new Date());
  if (!items) return fail(409, "already_claimed");
  return { ok: true, items };
}

export async function mailDelete(store, { playerId, id }) {
  const { me, err } = await needMe(store, playerId);
  if (err) return err;
  const m = await store.mailGet(me.id, Number(id));
  if (!m) return { ok: true };
  if (m.items && m.items.length && !m.claimedAt) return fail(409, "has_items");
  await store.mailDelete(me.id, Number(id));
  return { ok: true };
}

// ---------------- хранилища ----------------

export async function initSocialTables(sql) {
  // публичный номер героя: его можно показывать, в отличие от playerId
  await sql`CREATE SEQUENCE IF NOT EXISTS hero_no_seq START 10001`;
  await sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS hero_no BIGINT`;
  await sql`ALTER TABLE players ALTER COLUMN hero_no SET DEFAULT nextval('hero_no_seq')`;
  await sql`UPDATE players SET hero_no = nextval('hero_no_seq') WHERE hero_no IS NULL`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS players_hero_no_idx ON players (hero_no)`;
  await sql`CREATE INDEX IF NOT EXISTS players_name_lower_idx ON players (lower(name))`;
  await sql`
    CREATE TABLE IF NOT EXISTS friends (
      a UUID NOT NULL,
      b UUID NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (a, b)
    )`;
  await sql`CREATE INDEX IF NOT EXISTS friends_b_idx ON friends (b)`;
  await sql`
    CREATE TABLE IF NOT EXISTS mail (
      id BIGSERIAL PRIMARY KEY,
      to_id UUID NOT NULL,
      from_id UUID,
      from_name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'player',
      subject TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      items JSONB NOT NULL DEFAULT '[]',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL,
      read_at TIMESTAMPTZ,
      claimed_at TIMESTAMPTZ
    )`;
  await sql`CREATE INDEX IF NOT EXISTS mail_to_idx ON mail (to_id, id DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS mail_from_idx ON mail (from_id, created_at)`;
}

export async function purgeMail(sql) {
  await sql`DELETE FROM mail WHERE expires_at < NOW()`;
}

export function createSqlSocialStore(sql) {
  // список колонок вставляем текстом: запросы с ним идут через sql(text, params)
  const HERO_COLS = "p.id, p.hero_no, p.name, p.class_id, p.updated_at, p.banned_at, p.avatar AS av, p.class_id AS av_class, p.data->'player'->>'gender' AS av_gender, p.data->'player'->>'frame' AS av_frame, p.data->'player'->>'level' AS level, p.data->'player'->>'rank' AS rank";
  const hero = (r) => r && ({
    id: r.id, hid: r.hero_no != null ? Number(r.hero_no) : null, name: r.name, classId: r.class_id,
    updatedAt: r.updated_at, bannedAt: r.banned_at, avatar: rowAvatar(r), frame: rowFrame(r),
    level: Number(r.level) || 1, rank: r.rank || "Искра",
  });
  const letter = (r) => r && ({
    id: Number(r.id), toId: r.to_id, fromId: r.from_id, fromName: r.from_name, fromHid: r.from_hid != null ? Number(r.from_hid) : null,
    kind: r.kind, subject: r.subject, body: r.body, items: Array.isArray(r.items) ? r.items : [],
    createdAt: r.created_at, expiresAt: r.expires_at, readAt: r.read_at, claimedAt: r.claimed_at,
  });
  return {
    async heroByHid(hid) {
      if (!Number.isInteger(hid) || hid < 1) return null;
      const r = await sql`SELECT p.id, p.hero_no, p.name, p.class_id, p.updated_at, p.banned_at, p.avatar AS av, p.class_id AS av_class,
          p.data->'player'->>'gender' AS av_gender, p.data->'player'->>'frame' AS av_frame,
          jsonb_build_object('player', p.data->'player', 'itemCatalog', p.data->'itemCatalog') AS data
        FROM players p WHERE p.hero_no = ${hid}`;
      return r[0] ? { ...hero(r[0]), data: r[0].data || {} } : null;
    },
    async heroById(id) {
      const r = await sql(`SELECT ${HERO_COLS} FROM players p WHERE p.id = $1`, [id]);
      return hero(r[0]) || null;
    },
    async heroByName(name) {
      const r = await sql(`SELECT ${HERO_COLS} FROM players p WHERE lower(p.name) = lower($1) AND p.banned_at IS NULL ORDER BY p.updated_at DESC LIMIT 1`, [name]);
      return hero(r[0]) || null;
    },
    async findHeroes(q, limit) {
      const like = q.toLowerCase().replace(/[\\%_]/g, (c) => "\\" + c) + "%";
      const r = await sql(`SELECT ${HERO_COLS} FROM players p WHERE lower(p.name) LIKE $1 AND p.banned_at IS NULL AND p.data ? 'player'
        ORDER BY p.updated_at DESC LIMIT $2`, [like, limit]);
      return r.map(hero);
    },
    async pantheonOf(playerId) {
      const r = await sql`SELECT g.id, g.name, g.emblem, m.role FROM pantheon_members m JOIN pantheons g ON g.id = m.pantheon_id WHERE m.player_id = ${playerId} LIMIT 1`;
      return r[0] ? { id: Number(r[0].id), name: r[0].name, emblem: r[0].emblem, role: r[0].role } : null;
    },
    async friendRow(a, b) {
      const r = await sql`SELECT a, b, status FROM friends WHERE a = ${a} AND b = ${b}`;
      return r[0] || null;
    },
    async setFriend(a, b, status) {
      await sql`INSERT INTO friends (a, b, status) VALUES (${a}, ${b}, ${status}) ON CONFLICT (a, b) DO UPDATE SET status = EXCLUDED.status`;
    },
    async deleteFriend(a, b) { await sql`DELETE FROM friends WHERE a = ${a} AND b = ${b}`; },
    async friendCount(id) {
      const r = await sql`SELECT COUNT(*)::int AS n FROM friends WHERE (a = ${id} OR b = ${id}) AND status = 'accepted'`;
      return r[0]?.n || 0;
    },
    async incomingCount(id) {
      const r = await sql`SELECT COUNT(*)::int AS n FROM friends WHERE b = ${id} AND status = 'pending'`;
      return r[0]?.n || 0;
    },
    async friendsOf(id) {
      const r = await sql(`
        SELECT f.a, f.b, f.status, ${HERO_COLS}
        FROM friends f JOIN players p ON p.id = CASE WHEN f.a = $1 THEN f.b ELSE f.a END
        WHERE (f.a = $1 OR f.b = $1) AND p.banned_at IS NULL
        LIMIT 300`, [id]);
      return r.map((x) => ({ from: x.a, status: x.status, hero: hero(x) }));
    },
    async mailList(id, now) {
      const r = await sql`SELECT m.*, p.hero_no AS from_hid FROM mail m LEFT JOIN players p ON p.id = m.from_id
        WHERE m.to_id = ${id} AND m.expires_at > ${now} ORDER BY m.id DESC LIMIT ${SOCIAL.mailBoxMax + 20}`;
      return r.map(letter);
    },
    async mailUnread(id, now) {
      const r = await sql`SELECT COUNT(*)::int AS n FROM mail WHERE to_id = ${id} AND expires_at > ${now}
        AND (read_at IS NULL OR (claimed_at IS NULL AND jsonb_array_length(items) > 0))`;
      return r[0]?.n || 0;
    },
    async mailCount(id, now) {
      const r = await sql`SELECT COUNT(*)::int AS n FROM mail WHERE to_id = ${id} AND expires_at > ${now}`;
      return r[0]?.n || 0;
    },
    async mailSentSince(fromId, since) {
      const r = await sql`SELECT COUNT(*)::int AS n FROM mail WHERE from_id = ${fromId} AND kind = 'player' AND created_at > ${since}`;
      return r[0]?.n || 0;
    },
    async lootSince(id, since) {
      const r = await sql`SELECT COUNT(*)::int AS n FROM mail WHERE to_id = ${id} AND kind = 'loot' AND created_at > ${since}`;
      return r[0]?.n || 0;
    },
    async mailAdd(m) {
      const r = await sql`INSERT INTO mail (to_id, from_id, from_name, kind, subject, body, items, created_at, expires_at)
        VALUES (${m.toId}, ${m.fromId}, ${m.fromName}, ${m.kind}, ${m.subject}, ${m.body}, ${JSON.stringify(m.items || [])}::jsonb, ${m.createdAt}, ${m.expiresAt})
        RETURNING id`;
      return r[0] ? Number(r[0].id) : null;
    },
    async dialogRows(id, now) {
      const r = await sql`SELECT id, to_id, from_id, from_name, kind, subject, body, items, created_at, expires_at, read_at, claimed_at
        FROM mail WHERE kind = 'player' AND (to_id = ${id} OR from_id = ${id}) AND expires_at > ${now}
        ORDER BY id DESC LIMIT 1000`;
      return r.map(letter);
    },
    async dialogWith(me, other, now, limit) {
      const r = await sql`SELECT id, to_id, from_id, from_name, kind, subject, body, items, created_at, expires_at, read_at, claimed_at
        FROM mail WHERE kind = 'player' AND expires_at > ${now}
          AND ((to_id = ${me} AND from_id = ${other}) OR (to_id = ${other} AND from_id = ${me}))
        ORDER BY id DESC LIMIT ${limit}`;
      return r.reverse().map(letter);
    },
    async dialogMarkRead(me, other) {
      await sql`UPDATE mail SET read_at = NOW() WHERE kind = 'player' AND to_id = ${me} AND from_id = ${other} AND read_at IS NULL`;
    },
    async mailGet(to, id) {
      const r = await sql`SELECT * FROM mail WHERE id = ${id} AND to_id = ${to}`;
      return letter(r[0]) || null;
    },
    async mailMarkRead(to, id) { await sql`UPDATE mail SET read_at = COALESCE(read_at, NOW()) WHERE id = ${id} AND to_id = ${to}`; },
    async mailClaim(to, id, now) {
      const r = await sql`UPDATE mail SET claimed_at = NOW(), read_at = COALESCE(read_at, NOW())
        WHERE id = ${id} AND to_id = ${to} AND claimed_at IS NULL AND expires_at > ${now} AND jsonb_array_length(items) > 0
        RETURNING items`;
      return r[0] ? r[0].items : null;
    },
    async mailDelete(to, id) { await sql`DELETE FROM mail WHERE id = ${id} AND to_id = ${to}`; },
  };
}

// хранилище в памяти для тестов: players = [{ id, hid, name, classId, data, bannedAt }]
export function createMemorySocialStore(players, pantheons) {
  const byId = { get: (id) => players.find((p) => p.id === id) };
  const friends = new Map();
  const mail = [];
  let seq = 0;
  const hero = (p) => p && ({
    id: p.id, hid: p.hid, name: p.name, classId: p.classId, updatedAt: p.updatedAt || null, bannedAt: p.bannedAt || null,
    avatar: playerAvatar({ classId: p.classId, avatar: p.avatar, gender: p.data?.player?.gender }) || resolveAvatar(null, p.classId, "male"),
    frame: playerFrame({ classId: p.classId, frame: p.data?.player?.frame }),
    level: Number(p.data?.player?.level) || 1, rank: p.data?.player?.rank || "Искра", data: p.data || {},
  });
  const alive = (m, now) => m.expiresAt > now;
  return {
    friends, mail,
    async heroByHid(hid) { return hero(players.find((p) => p.hid === hid)) || null; },
    async heroById(id) { return hero(byId.get(id)) || null; },
    async heroByName(name) { return hero(players.find((p) => p.name.toLowerCase() === name.toLowerCase() && !p.bannedAt)) || null; },
    async findHeroes(q, limit) { return players.filter((p) => p.name.toLowerCase().startsWith(q.toLowerCase()) && !p.bannedAt).slice(0, limit).map(hero); },
    async pantheonOf(id) { return (pantheons && pantheons[id]) || null; },
    async friendRow(a, b) { return friends.get(a + ">" + b) || null; },
    async setFriend(a, b, status) { friends.set(a + ">" + b, { a, b, status }); },
    async deleteFriend(a, b) { friends.delete(a + ">" + b); },
    async friendCount(id) { return [...friends.values()].filter((f) => (f.a === id || f.b === id) && f.status === "accepted").length; },
    async incomingCount(id) { return [...friends.values()].filter((f) => f.b === id && f.status === "pending").length; },
    async friendsOf(id) {
      return [...friends.values()].filter((f) => f.a === id || f.b === id)
        .map((f) => ({ from: f.a, status: f.status, hero: hero(byId.get(f.a === id ? f.b : f.a)) }));
    },
    async mailList(id, now) { return mail.filter((m) => m.toId === id && alive(m, now)).sort((x, y) => y.id - x.id); },
    async mailUnread(id, now) { return mail.filter((m) => m.toId === id && alive(m, now) && (!m.readAt || (m.items.length && !m.claimedAt))).length; },
    async mailCount(id, now) { return mail.filter((m) => m.toId === id && alive(m, now)).length; },
    async mailSentSince(fromId, since) { return mail.filter((m) => m.fromId === fromId && m.kind === "player" && m.createdAt > since).length; },
    async lootSince(id, since) { return mail.filter((m) => m.toId === id && m.kind === "loot" && m.createdAt > since).length; },
    async mailAdd(m) { seq += 1; mail.push({ ...m, id: seq, readAt: null, claimedAt: null }); return seq; },
    async dialogRows(id, now) { return mail.filter((m) => m.kind === "player" && (m.toId === id || m.fromId === id) && alive(m, now)).sort((x, y) => y.id - x.id); },
    async dialogWith(me, other, now, limit) {
      return mail.filter((m) => m.kind === "player" && alive(m, now) && ((m.toId === me && m.fromId === other) || (m.toId === other && m.fromId === me)))
        .sort((x, y) => x.id - y.id).slice(-limit);
    },
    async dialogMarkRead(me, other) { mail.forEach((m) => { if (m.kind === "player" && m.toId === me && m.fromId === other && !m.readAt) m.readAt = new Date(); }); },
    async mailGet(to, id) { return mail.find((m) => m.id === id && m.toId === to) || null; },
    async mailMarkRead(to, id) { const m = mail.find((x) => x.id === id && x.toId === to); if (m && !m.readAt) m.readAt = new Date(); },
    async mailClaim(to, id, now) {
      const m = mail.find((x) => x.id === id && x.toId === to);
      if (!m || m.claimedAt || !alive(m, now) || !m.items.length) return null;
      m.claimedAt = new Date(); m.readAt = m.readAt || m.claimedAt;
      return m.items;
    },
    async mailDelete(to, id) { const i = mail.findIndex((m) => m.id === id && m.toId === to); if (i >= 0) mail.splice(i, 1); },
  };
}

export async function handleSocial(req, res, ctx) {
  const { method, reqPath, url, send, readBody, bearerToken, sql, isUuid, getSessionUser, playerIdForUser, clientIp, allowWrite } = ctx;
  const store = ctx.store || createSqlSocialStore(sql);
  const route = reqPath.replace(/\/+$/, "");
  const now = new Date();
  const resolveId = async (candidate) => (await resolveHero(ctx, req, candidate)).id;
  const reply = (result) => send(req, res, result.ok ? 200 : (result.status || 400), result);
  try {
    if (method === "GET") {
      const q = url.searchParams;
      if (route === "/api/social/hero") return reply(await heroProfile(store, { hid: q.get("hid"), playerId: await resolveId(q.get("playerId")) }));
      if (route === "/api/social/find") return reply(await findHeroes(store, { q: q.get("q") }));
      if (route === "/api/social/friends") return reply(await friendsList(store, { playerId: await resolveId(q.get("playerId")) }));
      if (route === "/api/social/mail") return reply(await mailList(store, { playerId: await resolveId(q.get("playerId")), now }));
      if (route === "/api/social/dialogs") return reply(await dialogs(store, { playerId: await resolveId(q.get("playerId")), now }));
      if (route === "/api/social/dialog") return reply(await dialog(store, { playerId: await resolveId(q.get("playerId")), hid: q.get("hid"), now }));
      if (route === "/api/social/badges") return reply(await badges(store, { playerId: await resolveId(q.get("playerId")), now }));
      return send(req, res, 404, { error: "Not found" });
    }
    if (method !== "POST") return send(req, res, 404, { error: "Not found" });
    if (allowWrite && !allowWrite(clientIp(req))) return send(req, res, 429, { error: "Too many requests" });
    const body = (await readBody(req)) || {};
    const playerId = await resolveId(body.playerId);
    switch (route) {
      case "/api/social/friend": return reply(await friendAction(store, { playerId, hid: body.hid, action: body.action }));
      case "/api/social/mail/send": return reply(await sendMail(store, { playerId, to: body.to, subject: body.subject, body: body.body, now }));
      case "/api/social/mail/loot": return reply(await lootMail(store, { playerId, items: body.items, source: body.source, now }));
      case "/api/social/mail/read": return reply(await mailRead(store, { playerId, id: body.id }));
      case "/api/social/mail/claim": return reply(await mailClaim(store, { playerId, id: body.id, now }));
      case "/api/social/mail/delete": return reply(await mailDelete(store, { playerId, id: body.id }));
      default: return send(req, res, 404, { error: "Not found" });
    }
  } catch (e) {
    console.error("social", e);
    return send(req, res, 500, { ok: false, error: "server" });
  }
}
