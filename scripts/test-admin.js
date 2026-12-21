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
  refillStamina,
  ITEM_CATALOG,
  HUNT_STAMINA_MAX,
} from "../src/admin.js";
import { adminLoginsFromEnv, BAN_MESSAGE } from "../src/auth.js";
import { talentPointsEarned, sanitizeTalents, resetTalents, emptyTalents, sanitizeSkillLevels, SKILL_PLUS_MAX } from "../src/talents.js";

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


check("public player exposes talent totals", dirty.talentEarned === 13 && dirty.talentPoints === 0 && dirty.talentSpent === 0);

check("talent formula: level 1 is 0", talentPointsEarned(1) === 0);
check("talent formula: level 5 is 5", talentPointsEarned(5) === 5);
check("talent formula: level 10 is 11", talentPointsEarned(10) === 11);

const dirtyTree = sanitizeTalents({
  player: {
    level: 10,
    talents: {
      points: 99,
      earned: 1,
      spent: { might: 0 },
      nodes: { might_power: 3, might_rupture: 1, fake_node: 9, stout_vital: 99 },
      equipped: ["might_rupture", "might_rupture", "void_curse"],
      shopSkills: ["void_curse", "hack", "aeon_blade"],
      respecs: 2,
    },
  },
});
const st = dirtyTree.player.talents;
check("sanitize grants retroactive earned points", st.earned === 11);
check("sanitize caps node ranks and drops unknown", st.nodes.might_power === 3 && st.nodes.might_rupture === 1 && st.nodes.stout_vital === 3 && !("fake_node" in st.nodes));
check("sanitize derives unspent from earned minus spent", st.points === 11 - (3 + 1 + 3) && st.spent.might === 4 && st.spent.stout === 3);
check("sanitize keeps shop skills and unique equip", st.shopSkills.includes("void_curse") && st.shopSkills.includes("aeon_blade") && !st.shopSkills.includes("hack") && st.equipped[0] === "might_rupture" && st.equipped[1] === "void_curse" && st.equipped[2] === "aeon_blade" && st.equipped[3] === null && st.equipped.length === 4 && st.loadoutV === 1);
check("sanitize keeps respec count", st.respecs === 2);

const over = sanitizeTalents({
  player: { level: 2, talents: { nodes: { might_power: 3, might_crit: 3 } } },
});
check("sanitize wipes overspend", Object.keys(over.player.talents.nodes).length === 0 && over.player.talents.points === 1);

const reset = resetTalents({
  player: {
    level: 10,
    talents: { nodes: { might_power: 3 }, shopSkills: ["void_curse"], equipped: ["might_rupture", "void_curse"], respecs: 1 },
  },
});
check("reset refunds tree and keeps shop skill", reset.player.talents.points === 11 && reset.player.talents.earned === 11 && !reset.player.talents.nodes.might_power && reset.player.talents.shopSkills[0] === "void_curse" && reset.player.talents.equipped[0] === "void_curse" && reset.player.talents.equipped[1] === null && reset.player.talents.equipped.length === 4);

check("empty talents shape", emptyTalents().equipped.length === 4 && emptyTalents().points === 0 && emptyTalents().skillLevels && typeof emptyTalents().skillLevels === "object");

const leveled = sanitizeTalents({
  player: {
    classId: "guardian",
    rank: "Искра",
    level: 2,
    talents: {
      loadoutV: 1,
      equipped: ["chrono_shield"],
      skillLevels: { chrono_shield: 3, time_strike: 9, fake_skill: 2, void_curse: 1 },
    },
  },
});
const lv = leveled.player.talents.skillLevels;
check("sanitize keeps skill levels 0–5 and drops unknown ids", lv.chrono_shield === 3 && lv.time_strike === SKILL_PLUS_MAX && lv.void_curse === 1 && !("fake_skill" in lv));
check("sanitize defaults missing skillLevels to an object", Object.keys(sanitizeTalents({ player: { level: 1, talents: {} } }).player.talents.skillLevels).length === 0);

const resetKeeps = resetTalents({
  player: {
    level: 10,
    talents: { nodes: { might_power: 3 }, shopSkills: ["void_curse"], skillLevels: { void_curse: 4, chrono_shield: 2 } },
  },
});
check("reset keeps skill upgrade levels", resetKeeps.player.talents.skillLevels.void_curse === 4 && resetKeeps.player.talents.skillLevels.chrono_shield === 2);
check("sanitizeSkillLevels clamps", sanitizeSkillLevels({ aeon_blade: -2, second_breath: 5 }).second_breath === 5 && sanitizeSkillLevels({ aeon_blade: -2 }).aeon_blade === 0);

const migrated = sanitizeTalents({
  player: {
    classId: "guardian",
    rank: "Уголь",
    level: 4,
    talents: { equipped: ["void_curse", "second_breath"], shopSkills: ["void_curse", "second_breath"] },
  },
});
const mig = migrated.player.talents;
check("sanitize migrates old 2-slot loadout to class skills first", mig.equipped[0] === "chrono_shield" && mig.equipped[1] === "time_strike" && mig.equipped[2] === "flow_slow" && mig.equipped[3] === "bastion_pulse" && mig.loadoutV === 1);

const kept = sanitizeTalents({
  player: {
    classId: "guardian",
    rank: "Искра",
    level: 2,
    talents: { loadoutV: 1, equipped: ["flow_slow", "chrono_shield", "hack", "flow_slow", "time_strike"], shopSkills: [] },
  },
});
const keepEq = kept.player.talents.equipped;
check("sanitize drops stale ids and duplicates but keeps a custom 4-slot loadout", keepEq[0] === "flow_slow" && keepEq[1] === "chrono_shield" && keepEq[2] === "time_strike" && keepEq[3] === null && keepEq.length === 4);

const lowStam = refillStamina({ stamina: 12, staminaMax: 100, staminaAt: 1 });
check("refill stamina fills to max", lowStam.stamina === HUNT_STAMINA_MAX && lowStam.staminaMax === HUNT_STAMINA_MAX && lowStam.staminaAt > 1);
check("resource catalog includes hunt mats", ITEM_CATALOG.some((i) => i.id === "res_ether_dust") && ITEM_CATALOG.some((i) => i.id === "res_spark_core"));
const stamPlayer = publicPlayer({
  id: "00000000-0000-0000-0000-000000000099",
  data: { player: { level: 4, name: "Бессмертный" }, gold: 10, stamina: 17, staminaMax: 100 },
  name: "Бессмертный",
});
check("publicPlayer exposes stamina", stamPlayer.stamina === 17 && stamPlayer.staminaMax === 100);


if (failed) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log("\nall admin tests passed");

// таланты новых ярусов, класса, сплетений, мастерство и наборы не теряются при сохранении на сервер
{
  const full = sanitizeTalents({
    player: {
      classId: "guardian", rank: "Искра", level: 40,
      talents: {
        loadoutV: 1,
        nodes: { might_power: 3, might_pierce: 2, stout_aegis: 1, guardian_c1: 3, void_herald_c1: 3, hyb_storm: 1 },
        mastery: { m_power: 4, fake: 3 },
        activeSet: 1,
        sets: [{ nodes: { ether_will: 2, guardian_c2: 1 }, mastery: { m_life: 2 }, equipped: ["chrono_shield", null] }, null],
        equipped: ["chrono_shield"],
      },
    },
  });
  const t = full.player.talents;
  check("sanitize keeps extended, class and hybrid nodes", t.nodes.might_pierce === 2 && t.nodes.stout_aegis === 1 && t.nodes.guardian_c1 === 3 && t.nodes.hyb_storm === 1);
  check("sanitize drops other class nodes", !("void_herald_c1" in t.nodes));
  check("sanitize keeps mastery and counts it", t.mastery.m_power === 4 && !("fake" in t.mastery) && t.spent.mastery === 4 && t.spent.cls === 3 && t.spent.hybrid === 1);
  check("sanitize keeps talent sets", t.activeSet === 1 && t.sets[0] && t.sets[0].nodes.ether_will === 2 && t.sets[0].nodes.guardian_c2 === 1 && t.sets[0].mastery.m_life === 2 && t.sets[1] === null);
  const spentAll = 3 + 2 + 1 + 3 + 1 + 4;
  check("sanitize points include all branches", t.points === talentPointsEarned(40) - spentAll);
}

// эффекты событий
{
  const { EVENT_EFFECTS, effectPctFrom } = await import("../src/admin.js");
  const ok1 = validateEventPayload({ kind: "event", title: "Час", effect: "xp", power: 100 });
  check("event effect accepted", ok1.event && ok1.event.effect === "xp" && ok1.event.power === 100);
  check("event effect power range", Boolean(validateEventPayload({ kind: "event", title: "Час", effect: "xp", power: 999 }).error));
  check("unknown effect rejected", Boolean(validateEventPayload({ kind: "event", title: "Час", effect: "god" }).error));
  check("promo cannot have effect", Boolean(validateEventPayload({ kind: "promo", title: "А", effect: "gold" }).error));
  check("gift power fixed", validateEventPayload({ kind: "event", title: "Дар", effect: "gift", power: 5 }).event.power === 100);
  check("no effect by default", validateEventPayload({ kind: "event", title: "А" }).event.effect === "none");
  const now = Date.parse("2026-12-21T12:00:00Z");
  const rows = [
    { kind: "event", effect: "boss", power: 25, active: true, starts_at: "2026-12-21T10:00:00Z", ends_at: "2026-12-21T14:00:00Z" },
    { kind: "event", effect: "boss", power: 30, active: true, starts_at: "2026-12-22T10:00:00Z" },
    { kind: "event", effect: "boss", power: 10, active: false },
    { kind: "event", effect: "xp", power: 100, active: true },
  ];
  check("active boss pct sums only live events", effectPctFrom(rows, "boss", now) === 25);
  check("effects list has names", Object.values(EVENT_EFFECTS).every((x) => x.name));
}

// сезоны пропуска
{
  const { validateSeasonPayload, currentSeason } = await import("../src/admin.js");
  const now = Date.parse("2026-12-21T12:00:00Z");
  const v = validateSeasonPayload({ name: "Сезон Затмения", startsAt: "2026-12-22T00:00:00Z" }, now);
  check("season 30 days by default", v.season && Date.parse(v.season.endsAt) - Date.parse(v.season.startsAt) === 30 * 86400000);
  check("season needs name", Boolean(validateSeasonPayload({}, now).error));
  check("season days limit", Boolean(validateSeasonPayload({ name: "x", days: 400 }, now).error));
  const rows = [
    { id: "old", name: "Старый", starts_at: "2026-11-01T00:00:00Z", ends_at: "2026-12-01T00:00:00Z" },
    { id: "cur", name: "Текущий", starts_at: "2026-12-10T00:00:00Z", ends_at: "2027-01-09T00:00:00Z" },
    { id: "fut", name: "Будущий", starts_at: "2027-01-10T00:00:00Z", ends_at: "2027-02-09T00:00:00Z" },
  ];
  check("current season picked", currentSeason(rows, now).id === "cur");
  check("no season between", currentSeason(rows, Date.parse("2027-01-09T12:00:00Z")) === null);
}
