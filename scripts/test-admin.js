import {
  requireAdmin,
  publicPlayer,
  sanitizeAudit,
  cleanHeroName,
  isAdminRole,
  allowAdminAttempt,
} from "../src/admin.js";
import { adminLoginsFromEnv, BAN_MESSAGE } from "../src/auth.js";

let failed = 0;
function check(name, cond) {
  if (cond) console.log("ok  ", name);
  else {
    failed += 1;
    console.error("FAIL", name);
  }
}

const fakeSql = async () => [];

let r = await requireAdmin(fakeSql, null, { getSessionUser: async () => ({ role: "admin" }) });
check("no session token returns 401", r.status === 401 && r.error === "Unauthorized");

r = await requireAdmin(fakeSql, "tok_xxxxxxxxxxxxxxxxxxxx", { getSessionUser: async () => null });
check("unknown session returns 401", r.status === 401 && r.error === "Unauthorized");

r = await requireAdmin(fakeSql, "tok_xxxxxxxxxxxxxxxxxxxx", {
  getSessionUser: async () => ({ userId: "u1", login: "Ion", role: "player", bannedAt: null }),
});
check("non-admin session returns 403", r.status === 403 && r.error === "Forbidden");

r = await requireAdmin(fakeSql, "tok_xxxxxxxxxxxxxxxxxxxx", {
  getSessionUser: async () => ({ userId: "u2", login: "Admin", role: "admin", bannedAt: null }),
});
check("admin session is allowed", r.admin?.login === "Admin" && r.admin.role === "admin" && !r.status);

r = await requireAdmin(fakeSql, "tok_xxxxxxxxxxxxxxxxxxxx", {
  getSessionUser: async () => ({ userId: "u3", login: "Admin", role: "admin", bannedAt: new Date().toISOString() }),
});
check("banned admin is rejected", r.status === 403 && r.error === BAN_MESSAGE);

check("isAdminRole only admin", isAdminRole("admin") && !isAdminRole("player") && !isAdminRole(""));

check("ADMIN_LOGINS parses list case-insensitively", JSON.stringify(adminLoginsFromEnv("Admin, Foo, admin")) === JSON.stringify(["admin", "foo"]));
check("ADMIN_LOGINS empty is empty", adminLoginsFromEnv("").length === 0 && adminLoginsFromEnv(undefined).length === 0);

check("hero name accepts unicode", cleanHeroName(" Бессмертный ") === "Бессмертный");
check("hero name rejects empty", cleanHeroName("   ") === null);
check("hero name rejects 21 chars", cleanHeroName("а".repeat(21)) === null);
check("hero name rejects markup", cleanHeroName("<script>") === null);

const dirty = publicPlayer({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Бессмертный",
  class_id: "guardian",
  user_id: "22222222-2222-4222-8222-222222222222",
  login: "Admin",
  role: "admin",
  updated_at: "2026-11-30T10:00:00.000Z",
  banned_at: null,
  token_hash: "SHOULD_NOT_LEAK",
  password_hash: "SHOULD_NOT_LEAK",
  password_salt: "SHOULD_NOT_LEAK",
  data: {
    player: { name: "Бессмертный", level: 12, experience: 400, rank: "Пламя" },
    etherit: 7,
    gold: 15,
    flags: { act1Done: true },
    inventory: { spark_helm: 1 },
  },
}, { includeSave: true });

const blob = JSON.stringify(dirty);
check("public player has display fields", dirty.login === "Admin" && dirty.name === "Бессмертный" && dirty.level === 12 && dirty.act === 1 && dirty.etherit === 7 && dirty.gold === 15);
check("public player never includes hashes or tokens", !blob.includes("SHOULD_NOT_LEAK") && !("token_hash" in dirty) && !("password_hash" in dirty) && !("password_salt" in dirty) && !("token" in dirty) && !("session" in dirty));

const audited = sanitizeAudit({
  heroName: "Новый",
  password_hash: "nope",
  token: "nope",
  token_hash: "nope",
  session: "nope",
  nested: { password: "nope", ok: 1 },
});
check("sanitize audit drops secrets", audited.heroName === "Новый" && audited.nested.ok === 1 && !("password_hash" in audited) && !("token" in audited) && !("session" in audited) && !("password" in audited.nested));

const ip = "203.0.113.10";
let allowed = 0;
let blocked = false;
for (let i = 0; i < 70; i++) {
  if (allowAdminAttempt(ip)) allowed += 1;
  else blocked = true;
}
check("admin rate limit eventually blocks", allowed === 60 && blocked);

if (failed) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log("\nall admin tests passed");
