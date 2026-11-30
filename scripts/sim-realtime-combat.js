#!/usr/bin/env node
/**
 * Симуляция боёв в реальном времени (без DOM).
 * Период атаки игрока: 8 / (1 + скорость/10), врага: 9 / (1 + скорость/10).
 * Реген энергии: 3 + воля*0.25/с, за обычный удар: 4 + воля*0.1.
 * Таланты: типичная прокачка (1 очко за уровень, 2 на каждом 5-м).
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");

function sliceConst(name, untilName) {
  const start = html.indexOf(`const ${name} =`);
  if (start < 0) throw new Error("missing " + name);
  const end = untilName ? html.indexOf(`const ${untilName} =`, start + 1) : html.length;
  if (end < 0) throw new Error("missing end " + untilName);
  return html.slice(start, end);
}

const source = [
  sliceConst("CLASSES", "CLASS_GROWTH"),
  sliceConst("CLASS_GROWTH", "ENEMIES") ? null : "",
  sliceConst("CLASS_GROWTH", "UNIQUE_ENEMIES").includes("const RANKS")
    ? sliceConst("CLASS_GROWTH", "UNIQUE_ENEMIES") // may include ENEMIES and RANKS? No, ENEMIES is between CLASS_GROWTH and UNIQUE?
    : sliceConst("CLASS_GROWTH", "ENEMIES")
].filter(Boolean).join("\n");

// Build a reliable slice: CLASSES .. end of Combat (before STATUS_ICONS),
// plus RANKS if not included (it is after ENEMIES).
const blockStart = html.indexOf("const CLASSES =");
const combatStart = html.indexOf("const Combat = {");
const statusStart = html.indexOf("\nconst STATUS_ICONS = {");
if (blockStart < 0 || combatStart < 0 || statusStart < 0) {
  throw new Error("failed to locate game data");
}
const ranksStart = html.indexOf("const RANKS =");
const data = html.slice(blockStart, combatStart) + html.slice(combatStart, statusStart);
// RANKS is between ENEMIES and QUESTS, which is before Combat? Let's not worry — include everything from CLASSES to STATUS_ICONS.

const ctx = {
  console,
  GameState: { player: null, gold: 0, inventory: {}, flags: { defeated: {} }, quests: {} },
  Game: {
    isDefeated() { return false; },
    markDefeated() {},
    checkLevelUp() {},
    addItem() {},
    updateQuestsAfterCombat() {},
    save() {},
    talentMods() { return (ctx.Talents && ctx.Talents.mods()) || {}; },
    combatAbilities() { return ctx.Talents ? ctx.Talents.combatAbilities() : ((ctx.GameState.player && ctx.GameState.player.abilities) || []); }
  },
  UI: { addLog() {}, updateCombatLive() {}, afterRealtimeAction() {}, renderCombat() {}, renderPlayerPanel() {}, renderAll() {} },
  Sound: { play() {} },
  BattleFX: { float() {}, syncBars() {}, playDots() {}, playHits() {}, playHeal() {}, delay() { return Promise.resolve(); }, onCombatStart() {}, slideEnemyIn() {}, showOutcome() { return Promise.resolve(); } },
  ITEMS: new Proxy({}, { get: (_t, id) => ({ name: String(id) }) }),
  goldFor(enemy) { return Math.max(1, Math.floor((enemy.experience || 10) / 8)); },
  localStorage: { getItem() { return null; }, setItem() {} },
  document: { hidden: false, addEventListener() {}, getElementById() { return null; } },
  requestAnimationFrame() { return 0; },
  cancelAnimationFrame() {},
  window: null,
  Math,
  JSON,
  Number,
  String,
  Object,
  Array,
  parseInt,
  parseFloat,
  isFinite,
  undefined
};
ctx.window = ctx;
ctx.globalThis = ctx;

vm.createContext(ctx);
const code = html.slice(blockStart, statusStart) + `
this.CLASSES = CLASSES;
this.CLASS_GROWTH = CLASS_GROWTH;
this.RANKS = RANKS;
this.ENEMIES = ENEMIES;
this.Combat = Combat;
this.TALENT_TREE = (typeof TALENT_TREE !== "undefined") ? TALENT_TREE : null;
this.TALENT_BRANCHES = (typeof TALENT_BRANCHES !== "undefined") ? TALENT_BRANCHES : null;
this.SKILL_SHOP = (typeof SKILL_SHOP !== "undefined") ? SKILL_SHOP : null;
this.Talents = (typeof Talents !== "undefined") ? Talents : null;
`;
try {
  vm.runInContext(code, ctx, { filename: "index.html#combat" });
} catch (err) {
  console.error(err);
  process.exit(1);
}

const { CLASSES, CLASS_GROWTH, RANKS, ENEMIES, Combat, Talents } = ctx;
if (!CLASSES || !Combat || !ENEMIES) throw new Error("eval failed");

Combat.startLoop = function startLoop() { this._lastTs = 0; this._acc = 0; };
Combat.stopLoop = function stopLoop() { this._raf = 0; };

function makePlayer(classId, level) {
  const classData = CLASSES[classId];
  const player = {
    name: classData.name,
    classId,
    level: 1,
    experience: 0,
    experienceToNext: 100,
    rank: "Искра",
    rankProgress: 0,
    health: classData.baseStats.health,
    maxHealth: classData.baseStats.health,
    energy: classData.baseStats.energy,
    maxEnergy: classData.baseStats.energy,
    power: classData.baseStats.power,
    accuracy: classData.baseStats.accuracy,
    will: classData.baseStats.will,
    vitality: classData.baseStats.vitality,
    speed: classData.baseStats.speed,
    shield: 0,
    abilities: JSON.parse(JSON.stringify(classData.abilities)),
    effects: [],
    crit: 0
  };
  for (let n = 2; n <= level; n++) {
    player.level = n;
    player.maxHealth += 12;
    player.health = player.maxHealth;
    player.maxEnergy += 8;
    player.energy = player.maxEnergy;
    player.power += 2;
    player.accuracy += 1;
    player.will += 1;
    player.vitality += 2;
    player.speed += 1;
    player.rankProgress = n - 1;
  }
  const score = Math.max(player.rankProgress, player.level - 1);
  let rankName = RANKS[0].name;
  let rankIndex = 0;
  RANKS.forEach((row, i) => { if (score >= row.need) { rankName = row.name; rankIndex = i; } });
  player.rank = rankName;
  const growth = CLASS_GROWTH[classId] || [];
  growth.forEach((ab) => {
    const need = RANKS.findIndex(row => row.name === ab.rank);
    if (need < 0 || rankIndex < need) return;
    if (player.abilities.some(have => have.id === ab.id)) return;
    player.abilities.push(JSON.parse(JSON.stringify(ab)));
  });
  player.talents = null;
  player.talentBonus = { maxHealth: 0, maxEnergy: 0, crit: 0 };
  if (Talents) {
    const prev = ctx.GameState.player;
    ctx.GameState.player = player;
    Talents.ensure();
    Talents.spendTypical(player);
    ctx.GameState.player = prev;
  }
  return player;
}

function runFight(classId, level, enemyId, seedTrials = 12) {
  const times = [];
  let wins = 0;
  let losses = 0;
  let hpLeft = 0;
  for (let t = 0; t < seedTrials; t++) {
    ctx.GameState.player = makePlayer(classId, level);
    ctx.GameState.gold = 0;
    Combat.hunt = false;
    Combat.huntStop = false;
    Combat.huntSession = null;
    Combat.simAI = true;
    Combat.autoAttack = true;
    Combat.paused = false;
    Combat._visPaused = false;
    Combat.potionCd = 0;
    Combat.fightTime = 0;
    const ok = Combat.start(enemyId);
    if (!ok) throw new Error("start failed " + enemyId);
    Combat.simAI = true;
    Combat.autoAttack = true;
    const step = Combat.STEP;
    const limit = 180;
    let guard = 0;
    while (Combat.isActive && Combat.fightTime < limit && guard < 20000) {
      Combat.step(step);
      guard++;
    }
    const time = Combat.fightTime;
    const won = !!(Combat.lastResult && Combat.lastResult.won);
    if (won) {
      wins++;
      times.push(time);
      hpLeft += Math.max(0, ctx.GameState.player.health) / Math.max(1, ctx.GameState.player.maxHealth);
    } else {
      losses++;
      times.push(time);
    }
  }
  times.sort((a, b) => a - b);
  const avg = times.reduce((s, x) => s + x, 0) / times.length;
  const mid = times[Math.floor(times.length / 2)];
  return {
    classId,
    level,
    enemyId,
    wins,
    losses,
    trials: seedTrials,
    winRate: wins / seedTrials,
    avgTime: avg,
    medianTime: mid,
    minTime: times[0],
    maxTime: times[times.length - 1],
    avgHpIfWin: wins ? hpLeft / wins : 0
  };
}

const cases = [
  // level 1 tutorial and first quest
  ["guardian", 1, "training_dummy"],
  ["void_herald", 1, "training_dummy"],
  ["dawn_blade", 1, "training_dummy"],
  ["star_priest", 1, "training_dummy"],
  ["ether_shadow", 1, "training_dummy"],
  ["guardian", 1, "street_thug"],
  ["void_herald", 1, "street_thug"],
  ["dawn_blade", 1, "street_thug"],
  ["star_priest", 1, "street_thug"],
  ["ether_shadow", 1, "street_thug"],
  ["guardian", 3, "void_wisp"],
  ["void_herald", 3, "void_wisp"],
  ["dawn_blade", 3, "void_wisp"],
  ["star_priest", 3, "void_wisp"],
  ["ether_shadow", 3, "void_wisp"],
  ["guardian", 5, "arena_guardian"],
  ["void_herald", 5, "arena_guardian"],
  ["dawn_blade", 5, "arena_guardian"],
  ["star_priest", 5, "arena_guardian"],
  ["ether_shadow", 5, "arena_guardian"],
  ["guardian", 6, "gear_sentry"],
  ["dawn_blade", 6, "gear_sentry"],
  ["guardian", 7, "boss_cog_saint"],
  ["dawn_blade", 7, "boss_cog_saint"],
  ["star_priest", 7, "boss_cog_saint"],
  ["void_herald", 8, "void_chorister"],
  ["ether_shadow", 8, "void_chorister"],
  ["dawn_blade", 9, "boss_choir_heart"],
  ["star_priest", 9, "boss_choir_heart"],
  ["guardian", 10, "clockwork_wraith"],
  ["void_herald", 11, "boss_void_crown"],
  ["dawn_blade", 11, "boss_void_crown"],
  ["star_priest", 11, "boss_void_crown"],
  ["guardian", 11, "boss_void_crown"],
  ["ether_shadow", 11, "boss_void_crown"]
];

function fmt(n, d = 1) { return Number(n).toFixed(d); }

console.log("class          lv  enemy                 win   avg    med    min    max   hp%");
const rows = [];
for (const [cls, lv, en] of cases) {
  const r = runFight(cls, lv, en, 10);
  rows.push(r);
  const mark = r.winRate < 0.5 ? " !" : (r.avgTime > 60 && !en.startsWith("boss") ? " ~" : "  ");
  console.log(
    `${cls.padEnd(14)} ${String(lv).padStart(2)}  ${en.padEnd(20)} ${fmt(r.winRate * 100, 0).padStart(3)}%  ${fmt(r.avgTime)}s  ${fmt(r.medianTime)}s  ${fmt(r.minTime)}s  ${fmt(r.maxTime)}s  ${fmt(r.avgHpIfWin * 100, 0)}%${mark}`
  );
}

const dummy = rows.filter(r => r.enemyId === "training_dummy");
const normals = rows.filter(r => !r.enemyId.startsWith("boss_") && r.enemyId !== "training_dummy");
console.log("\nDummy win rate", (dummy.reduce((s, r) => s + r.winRate, 0) / dummy.length).toFixed(2),
  "avg time", (dummy.reduce((s, r) => s + r.avgTime, 0) / dummy.length).toFixed(1) + "s");
console.log("Normal win rate", (normals.reduce((s, r) => s + r.winRate, 0) / normals.length).toFixed(2),
  "avg time", (normals.reduce((s, r) => s + r.avgTime, 0) / normals.length).toFixed(1) + "s");
