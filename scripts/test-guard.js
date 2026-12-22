// Защита сервера: чей герой, адрес игрока, очередь, чистка сохранений.
import { resolveHero } from "../src/identity.js";
import { hashToken } from "../src/auth-crypto.js";
import { clientIp, isCloudflare } from "../src/client-ip.js";
import { withLock, lockCount } from "../src/lock.js";
import { cleanSaveNumbers, saveStamp, storedStamp } from "../src/save-clean.js";
import { cleanShownItem } from "../src/social.js";
import { handleWorldChat } from "../src/world-chat.js";
import { handleWorldBoss, createMemoryStore } from "../src/world-boss.js";

let failed = 0;
const check = (name, cond) => { if (cond) console.log("ok  ", name); else { failed += 1; console.error("FAIL", name); } };

const ANN = "00000000-0000-4000-8000-000000000001", BOB = "00000000-0000-4000-8000-000000000002", BAN = "00000000-0000-4000-8000-000000000003";
const TOK = { [ANN]: "a".repeat(32), [BOB]: "b".repeat(32), [BAN]: "c".repeat(32) }, SES = "s".repeat(32);
const heroes = {
  [ANN]: { id: ANN, name: "Анна", user_id: "u1", level: "12" },
  [BOB]: { id: BOB, name: "Боб", user_id: null, level: "3" },
  [BAN]: { id: BAN, name: "Бан", user_id: null, level: "3", banned_at: new Date() },
};
const sql = async (s, hash, id) => {
  const user = hash === hashToken(SES) ? "u1" : null;
  const row = id ? heroes[id] : user && heroes[ANN];
  return row ? [{ banned_at: null, user_banned: null, ...row, token_hash: hashToken(TOK[row.id]), session_user: user }] : [];
};
const isUuid = (v) => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);
const as = (tok) => ({ sql, isUuid, bearerToken: () => tok });
const who = async (tok, id) => (await resolveHero(as(tok), {}, id)).id;
check("own token works", (await who(TOK[BOB], BOB)) === BOB);
check("own session works", (await who(SES, ANN)) === ANN);
check("session without id gives own hero", (await who(SES, null)) === ANN);
check("no token: nobody", (await who(null, ANN)) === null);
check("foreign token: nobody", (await who(TOK[BOB], ANN)) === null);
check("session does not open foreign hero", (await who(SES, BOB)) === null);
check("banned hero: nobody", (await who(TOK[BAN], BAN)) === null);
check("level and name come from the save", (await resolveHero(as(SES), {}, ANN)).level === 12);

// через настоящие обработчики
const call = async (handler, extra, tok, body) => {
  let out; const send = (rq, rs, status, data) => { out = { status, ...data }; };
  await handler({}, {}, { ...as(tok), method: "POST", url: new URL("http://x/"), send, readBody: async () => body, ...extra });
  return out;
};
const said = [];
const chat = { last: new Map(), playerInfo: async (id) => heroes[id], add: async (m) => said.push(m) };
check("chat: cannot speak as another hero", !(await call(handleWorldChat, { reqPath: "/api/chat", store: chat }, TOK[BOB], { playerId: ANN, text: "я" })).ok && !said.length);
check("chat: owner can speak", (await call(handleWorldChat, { reqPath: "/api/chat", store: chat }, TOK[BOB], { playerId: BOB, text: "я" })).ok);
const boss = createMemoryStore();
const hits = await Promise.all([1, 2, 3, 4].map(() => call(handleWorldBoss, { reqPath: "/api/world-boss/hit", store: boss }, TOK[BOB], { playerId: BOB, damage: 999999, level: 80, name: "x" })));
check("boss: parallel hits count once", hits.filter((h) => h.ok).length === 1);
check("boss: damage cap uses the real level", hits.find((h) => h.ok).damage === 500 + 3 * 180);

const ip = (h) => clientIp({ headers: h, socket: { remoteAddress: "9.9.9.9" } });
check("cloudflare edge: real ip used", ip({ "fly-client-ip": "172.68.1.1", "cf-connecting-ip": "5.5.5.5" }) === "5.5.5.5");
check("direct request cannot fake ip", ip({ "fly-client-ip": "8.8.8.8", "cf-connecting-ip": "5.5.5.5" }) === "8.8.8.8");
check("ipv6 grouped by /64", ip({ "fly-client-ip": "2a01:4f8:1:2::1" }) === ip({ "fly-client-ip": "2a01:4f8:1:2:aaaa::5" }));
check("ipv6 cloudflare", isCloudflare("2606:4700::1") && !isCloudflare("2a01::1"));

const order = [];
await Promise.all([withLock("k", async () => { await new Promise((r) => setTimeout(r, 10)); order.push(1); }), withLock("k", async () => order.push(2))]);
await withLock("k", async () => { throw new Error("x"); }).catch(() => order.push(3));
check("lock keeps order, survives errors, cleans up", order.join() === "1,2,3" && lockCount() === 0);

const s = cleanSaveNumbers({ player: { power: "abc", vitality: "12", level: 1.5, crit: 0.2, rank: "<img>" }, gold: "NaN", etherit: 7 });
check("save numbers cleaned", s.player.power === 0 && s.player.vitality === 12 && s.player.level === 1 && s.player.crit === 0.2 && s.gold === 0 && s.etherit === 7 && s.player.rank === "Искра");
const now = Date.parse("2026-12-22T12:00:00Z");
check("future date replaced", saveStamp("2099-01-01T00:00:00Z", now) === "2026-12-22T12:00:00.000Z" && storedStamp("2099-01-01", now) === 0);
check("normal date kept", saveStamp("2026-12-22T11:59:00.000Z", now) === "2026-12-22T11:59:00.000Z");
const bad = cleanShownItem("h_abcd1234", { s: "chest", r: '"><img onerror=1>', l: 5 });
check("profile item: markup dropped", bad.rec === null && cleanShownItem("<b>", null) === null);
if (failed) process.exit(1);
