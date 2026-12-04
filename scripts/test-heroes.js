// Проверка эндпоинтов героев аккаунта на подставной «базе» (без сети и Neon).
import { handleAuth, MAX_HEROES, heroCount, listHeroes, playerIdForUser } from "../src/auth.js";
import { hashToken, tokenMatches } from "../src/auth-crypto.js";

let failed = 0;
function check(name, cond) {
  if (cond) console.log("ok  ", name);
  else {
    failed += 1;
    console.error("FAIL", name);
  }
}

const USER = "11111111-1111-4111-8111-111111111111";
const SESSION = "s".repeat(32);
const players = [];
let seq = 0;
function addPlayer(over) {
  seq += 1;
  const id = `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  players.push({
    id, name: "Hero" + seq, class_id: "guardian", user_id: null, token_hash: null,
    updated_at: new Date(2026, 0, seq).toISOString(), created_at: new Date(2026, 0, seq).toISOString(),
    data: { player: { level: seq, className: "Страж" } }, ...over,
  });
  return id;
}

function sql(strings, ...v) {
  const q = strings.join("?").replace(/\s+/g, " ").trim();
  if (q.includes("FROM sessions s JOIN users u")) {
    return Promise.resolve(v[0] === hashToken(SESSION)
      ? [{ user_id: USER, expires_at: new Date(Date.now() + 1e7).toISOString(), login: "tester", role: "player", banned_at: null }]
      : []);
  }
  if (q.startsWith("SELECT COUNT(*)::int AS n FROM players WHERE user_id")) {
    return Promise.resolve([{ n: players.filter((p) => p.user_id === v[0]).length }]);
  }
  if (q.includes("FROM players WHERE user_id = ? ORDER BY created_at")) {
    return Promise.resolve(players.filter((p) => p.user_id === v[0]).map((p) => ({
      id: p.id, name: p.name, class_id: p.class_id, updated_at: p.updated_at,
      level: String(p.data.player.level), class_name: p.data.player.className,
    })));
  }
  if (q.startsWith("SELECT id FROM players WHERE id = ? AND user_id = ?")) {
    return Promise.resolve(players.filter((p) => p.id === v[0] && p.user_id === v[1]).map((p) => ({ id: p.id })));
  }
  if (q.startsWith("SELECT id FROM players WHERE user_id = ? ORDER BY updated_at DESC")) {
    return Promise.resolve(players.filter((p) => p.user_id === v[0])
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 1).map((p) => ({ id: p.id })));
  }
  if (q.startsWith("DELETE FROM players WHERE id = ? AND user_id = ? RETURNING id")) {
    const i = players.findIndex((p) => p.id === v[0] && p.user_id === v[1]);
    if (i < 0) return Promise.resolve([]);
    const [gone] = players.splice(i, 1);
    return Promise.resolve([{ id: gone.id }]);
  }
  if (q.startsWith("SELECT id, token_hash, user_id FROM players WHERE id")) {
    return Promise.resolve(players.filter((p) => p.id === v[0]).map((p) => ({ id: p.id, token_hash: p.token_hash, user_id: p.user_id })));
  }
  if (q.startsWith("UPDATE players SET user_id = ? WHERE id = ? AND user_id IS NULL")) {
    const p = players.find((x) => x.id === v[1] && !x.user_id);
    if (!p) return Promise.resolve([]);
    p.user_id = v[0];
    return Promise.resolve([{ id: p.id }]);
  }
  throw new Error("unexpected query: " + q);
}

function call(method, reqPath, body, session = SESSION) {
  return new Promise((resolve) => {
    const req = { method, headers: { authorization: session ? `Bearer ${session}` : "" } };
    const res = {};
    const send = (_req, _res, status, payload) => resolve({ status, body: payload });
    const uuid = (x) => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x);
    handleAuth(req, res, {
      method, reqPath, url: new URL("http://x" + reqPath), sql, send,
      readBody: async () => body || {},
      bearerToken: (r) => (/^Bearer\s+(\S{20,})$/.exec(r.headers.authorization || "") || [])[1] || null,
      clientIp: () => "1.2.3.4", isUuid: uuid,
    });
  });
}

check("MAX_HEROES is 5", MAX_HEROES === 5);

// Три героя аккаунта, один гость с токеном, чужой герой.
const mine = [1, 2, 3].map(() => addPlayer({ user_id: USER }));
const guestToken = "guest-token-" + "x".repeat(20);
const guest = addPlayer({ token_hash: hashToken(guestToken) });
const foreign = addPlayer({ user_id: "22222222-2222-4222-8222-222222222222" });

check("heroCount counts only own heroes", (await heroCount(sql, USER)) === 3);
const listed = await listHeroes(sql, USER);
check("listHeroes returns 3 with level and class", listed.length === 3 && listed[2].level === 3 && listed[0].className === "Страж");
check("playerIdForUser honours preferred own hero", (await playerIdForUser(sql, USER, mine[0])) === mine[0]);
check("playerIdForUser ignores foreign preferred hero", (await playerIdForUser(sql, USER, foreign)) === mine[2]);

let r = await call("POST", "/api/auth/heroes/delete", { playerId: mine[1] }, null);
check("delete without session is 401", r.status === 401);
r = await call("POST", "/api/auth/heroes/delete", { playerId: foreign });
check("cannot delete a foreign hero", r.status === 404 && players.some((p) => p.id === foreign));
r = await call("POST", "/api/auth/heroes/delete", { playerId: "not-a-uuid" });
check("delete rejects bad id", r.status === 400);
r = await call("POST", "/api/auth/heroes/delete", { playerId: mine[1] });
check("delete own hero returns remaining heroes", r.status === 200 && r.body.heroes.length === 2 && !players.some((p) => p.id === mine[1]));

r = await call("POST", "/api/auth/heroes/attach", { playerId: guest, playerToken: "wrong-token-" + "y".repeat(20) });
check("attach with wrong guest token is 404", r.status === 404);
r = await call("POST", "/api/auth/heroes/attach", { playerId: guest, playerToken: guestToken });
check("attach guest hero adds it to account", r.status === 200 && r.body.heroes.length === 3);
r = await call("POST", "/api/auth/heroes/attach", { playerId: guest, playerToken: guestToken });
check("attach already-attached hero is 404", r.status === 404);

// Добить до лимита и проверить отказ.
while ((await heroCount(sql, USER)) < MAX_HEROES) addPlayer({ user_id: USER });
const guest2Token = "guest2-token-" + "z".repeat(20);
const guest2 = addPlayer({ token_hash: hashToken(guest2Token) });
r = await call("POST", "/api/auth/heroes/attach", { playerId: guest2, playerToken: guest2Token });
check("attach beyond 5 heroes is 409 hero_limit", r.status === 409 && r.body.error === "hero_limit");
check("guest hero stays unattached after refusal", players.find((p) => p.id === guest2).user_id === null);
check("token helper sanity", tokenMatches(guestToken, hashToken(guestToken)));

if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
