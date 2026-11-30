import {
  requireAdmin,
  publicPlayer,
  sanitizeAudit,
  cleanHeroName,
  isAdminRole,
  allowAdminAttempt,
  validateEventPayload,
  eventIsLive,
  publicEvent,
  EVENT_ICON_KEYS,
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

const evOk = validateEventPayload({
  kind: "event",
  title: " Искра ",
  body: "Знамение.",
  icon: "ui_event",
  sortOrder: 3,
  active: true,
});
check("valid event payload is accepted", evOk.event && evOk.event.title === "Искра" && evOk.event.kind === "event" && evOk.event.icon === "ui_event" && evOk.event.sortOrder === 3);

check("event kind is required", validateEventPayload({ title: "A" }).error);
check("event title length is checked", Boolean(validateEventPayload({ kind: "event", title: "" }).error) && Boolean(validateEventPayload({ kind: "event", title: "я".repeat(81) }).error));
check("event body length is checked", Boolean(validateEventPayload({ kind: "promo", title: "Акция", body: "x".repeat(401) }).error));
check("unknown event icon is rejected", Boolean(validateEventPayload({ kind: "event", title: "А", icon: "../secret" }).error));
check("event icon default depends on kind", validateEventPayload({ kind: "promo", title: "Акция" }).event.icon === "ui_promo");
check("event icon strips webp suffix", validateEventPayload({ kind: "event", title: "А", icon: "ui_event.webp" }).event.icon === "ui_event");
check("invalid start date is rejected", Boolean(validateEventPayload({ kind: "event", title: "А", startsAt: "not-a-date" }).error));
check("end before start is rejected", Boolean(validateEventPayload({ kind: "event", title: "А", startsAt: "2026-12-02T00:00:00.000Z", endsAt: "2026-12-01T00:00:00.000Z" }).error));
check("EVENT_ICON_KEYS has core home icons", EVENT_ICON_KEYS.includes("ui_event") && EVENT_ICON_KEYS.includes("ui_world_boss"));

const liveRow = { kind: "event", title: "A", active: true, startsAt: null, endsAt: null };
check("active event without dates is live", eventIsLive(liveRow, Date.parse("2026-11-30T12:00:00.000Z")));
check("inactive event is not live", !eventIsLive({ ...liveRow, active: false }, Date.parse("2026-11-30T12:00:00.000Z")));
check("future event is not live", !eventIsLive({ ...liveRow, startsAt: "2026-12-10T00:00:00.000Z" }, Date.parse("2026-11-30T12:00:00.000Z")));
check("expired event is not live", !eventIsLive({ ...liveRow, endsAt: "2026-11-01T00:00:00.000Z" }, Date.parse("2026-11-30T12:00:00.000Z")));

const pub = publicEvent({
  id: "11111111-1111-4111-8111-111111111111",
  kind: "event",
  title: "Искра",
  body: "Текст",
  icon: "ui_event",
  starts_at: null,
  ends_at: null,
  active: true,
  sort_order: 10,
  created_login: "Admin",
  created_at: "2026-11-30T10:00:00.000Z",
});
check("public event maps fields", pub.id.startsWith("1111") && pub.title === "Искра" && pub.icon === "ui_event" && pub.sortOrder === 10 && pub.active === true);
check("public event drops unknown icon", publicEvent({ ...pub, icon: "http://evil" }).icon === "ui_event");

if (failed) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log("\nall admin tests passed");
