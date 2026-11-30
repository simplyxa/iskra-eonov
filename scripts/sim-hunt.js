// Approximate hunt XP/hour vs story fight rewards at the same recommended level.
const HUNT_BOSS_EVERY = 10;
const ZONES = [
  { id: "lower_streets", levelMin: 1, xp: 24, gold: 4 },
  { id: "rust_gears", levelMin: 5, xp: 42, gold: 7 },
  { id: "echo_piers", levelMin: 10, xp: 66, gold: 11 },
  { id: "void_fringe", levelMin: 15, xp: 92, gold: 15 },
  { id: "sky_bastion", levelMin: 20, xp: 122, gold: 20 },
  { id: "spark_crown", levelMin: 25, xp: 158, gold: 26 },
];
const STORY = {
  1: { name: "манекен + громила", xp: 40 + 75, notes: "сюжетные бои один раз" },
  5: { name: "страж арены", xp: 150 },
  10: { name: "страж-шестерня + босс акта I", xp: 90 + 220 },
  15: { name: "хорист + босс акта II", xp: 110 + 260 },
  20: { name: "призрак + корона", xp: 140 + 400 },
  25: { name: "корона пустоты", xp: 400 },
};

function waveXp(zone, wave) {
  const mini = wave > 0 && wave % HUNT_BOSS_EVERY === 0;
  return Math.max(1, Math.round((zone.xp || 20) * (mini ? 2.2 : 1) * (1 + (wave - 1) * 0.03)));
}
function waveGold(zone, wave) {
  const mini = wave > 0 && wave % HUNT_BOSS_EVERY === 0;
  return Math.max(1, Math.round((zone.gold || 3) * (mini ? 2.4 : 1) * (1 + (wave - 1) * 0.025)));
}

function session(zone, waves) {
  let xp = 0, gold = 0, mini = 0;
  for (let w = 1; w <= waves; w++) {
    xp += waveXp(zone, w);
    gold += waveGold(zone, w);
    if (w % HUNT_BOSS_EVERY === 0) mini++;
  }
  return { xp, gold, mini };
}

function rollGear(trials, mini) {
  const counts = { none: 0, common: 0, uncommon: 0, rare: 0, epic: 0, legendary: 0 };
  for (let i = 0; i < trials; i++) {
    const roll = Math.random() * 100;
    let rarity = null;
    if (mini) {
      if (roll < 2) rarity = "legendary";
      else if (roll < 10) rarity = "epic";
      else if (roll < 35) rarity = "rare";
      else if (roll < 60) rarity = "uncommon";
      else if (roll < 85) rarity = "common";
    } else {
      if (roll < 0.08) rarity = "legendary";
      else if (roll < 0.48) rarity = "epic";
      else if (roll < 1.98) rarity = "rare";
      else if (roll < 5.98) rarity = "uncommon";
      else if (roll < 13.98) rarity = "common";
    }
    counts[rarity || "none"]++;
  }
  return counts;
}

function xpToReach(fromLevel, toLevel) {
  let need = 100;
  let total = 0;
  for (let lv = 1; lv < toLevel; lv++) {
    if (lv >= fromLevel) total += need;
    need = Math.floor(need * 1.45);
  }
  return total;
}

console.log("=== Охота: опыт и золото ===");
for (const z of ZONES) {
  const burst = session(z, 100);
  const hour = session(z, 20); // 20 волн/час при восстановлении 1/3 мин
  const story = STORY[z.levelMin];
  console.log(
    `${z.id} (ур. ${z.levelMin}+): 20 волн/час ${hour.xp} XP / ${hour.gold} зол.; 100 волн ${burst.xp} XP / ${burst.gold} зол. (${burst.mini} мини-боссов). Сюжет рядом: ${story ? story.xp + " XP (" + story.name + ")" : "—"}`
  );
}
console.log("Кривая опыта 1→5:", xpToReach(1, 5), "1→10:", xpToReach(1, 10), "5→10:", xpToReach(5, 10), "20→25:", xpToReach(20, 25));

const normal = rollGear(100000, false);
const boss = rollGear(100000, true);
function pct(c, n) { return ((c / n) * 100).toFixed(2) + "%"; }
console.log("=== Добыча снаряжения, 100000 бросков ===");
for (const k of ["common", "uncommon", "rare", "epic", "legendary"]) {
  console.log(`  ${k}: обычный враг ${pct(normal[k], 100000)} (цель ~ ${k==="common"?"8":k==="uncommon"?"4":k==="rare"?"1.5":k==="epic"?"0.4":"0.08"}%), мини-босс ${pct(boss[k], 100000)}`);
}
console.log("С учётом выносливости охота даёт стабильный фарм, а сюжет — крупную разовую награду. 20 волн/час в зоне 1 ≈ 500 XP, этого хватает примерно на уровень 2–3, но не на прыжок через весь акт.");
