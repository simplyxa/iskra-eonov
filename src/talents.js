import fs from "node:fs";

// Полный список узлов берётся из клиента: scripts/gen-talent-data.mjs пишет src/talent-data.json.
const TALENT_DATA = JSON.parse(fs.readFileSync(new URL("./talent-data.json", import.meta.url), "utf8"));

export const TALENT_NODE_MAX = Object.fromEntries(Object.entries(TALENT_DATA.nodes).map(([id, n]) => [id, n.max]));

export const TALENT_NODE_IDS = new Set(Object.keys(TALENT_NODE_MAX));

export const SHOP_SKILL_IDS = new Set(TALENT_DATA.shop);

export const TREE_ACTIVE_IDS = new Set(TALENT_DATA.treeActive);

export const TALENT_MASTERY_MAX = { ...TALENT_DATA.mastery };
export const TALENT_SET_COUNT = TALENT_DATA.sets;
const SPENT_KEYS = TALENT_DATA.spentKeys;

export const EQUIP_SLOT_COUNT = 4;

export const RANK_NAMES = ["Искра", "Уголь", "Пламя", "Маяк", "Созвездие", "Звезда", "Солнце", "Эон", "Вечность", "Абсолют"];

export const CLASS_SKILL_IDS = {
  guardian: ["chrono_shield", "time_strike", "flow_slow"],
  void_herald: ["reality_rift", "void_whisper", "collapse"],
  dawn_blade: ["light_slash", "flash", "blade_dance"],
  star_priest: ["star_blessing", "light_chain", "constellation_judgment"],
  ether_shadow: ["vanish", "strike_from_nowhere", "death_mark"],
};

export const CLASS_GROWTH_IDS = {
  guardian: [
    { rank: "Уголь", id: "bastion_pulse" },
    { rank: "Пламя", id: "epoch_slam" },
    { rank: "Маяк", id: "aegis_slow" },
    { rank: "Созвездие", id: "throne_guard" },
  ],
  void_herald: [
    { rank: "Уголь", id: "rift_needles" },
    { rank: "Пламя", id: "hollow_bleed" },
    { rank: "Маяк", id: "null_blind" },
    { rank: "Созвездие", id: "event_horizon" },
  ],
  dawn_blade: [
    { rank: "Уголь", id: "second_sun" },
    { rank: "Пламя", id: "glare_cut" },
    { rank: "Маяк", id: "sunrise_mark" },
    { rank: "Созвездие", id: "dawn_finale" },
  ],
  star_priest: [
    { rank: "Уголь", id: "minor_litany" },
    { rank: "Пламя", id: "star_chain" },
    { rank: "Маяк", id: "veil_of_stars" },
    { rank: "Созвездие", id: "apotheosis" },
  ],
  ether_shadow: [
    { rank: "Уголь", id: "needle_pair" },
    { rank: "Пламя", id: "ether_venom" },
    { rank: "Маяк", id: "second_vanish" },
    { rank: "Созвездие", id: "requiem" },
  ],
};

export function talentPointsEarned(level) {
  const lv = Math.max(1, Math.min(999, Math.trunc(Number(level) || 1)));
  return (lv - 1) + Math.floor(lv / 5);
}

function emptySpent() {
  return Object.fromEntries(SPENT_KEYS.map((k) => [k, 0]));
}

// узел героя: ветки, сплетения и узлы его класса
function nodeInfo(id, classId) {
  const n = TALENT_DATA.nodes[id];
  if (n) return { max: n.max, branch: n.branch };
  const cls = (TALENT_DATA.classNodes[classId] || []).find((x) => x.id === id);
  return cls ? { max: cls.max, branch: "cls" } : null;
}

// чистит узлы и мастерство; возвращает очищенное и сколько очков потрачено по веткам
function cleanTree(rawNodes, rawMastery, classId) {
  const nodes = {};
  const mastery = {};
  const spent = emptySpent();
  let total = 0;
  const srcN = rawNodes && typeof rawNodes === "object" && !Array.isArray(rawNodes) ? rawNodes : {};
  for (const [id, rank] of Object.entries(srcN)) {
    const info = nodeInfo(id, classId);
    if (!info) continue;
    const r = clampInt(rank, 0, info.max, 0);
    if (r < 1) continue;
    nodes[id] = r;
    spent[info.branch] += r;
    total += r;
  }
  const srcM = rawMastery && typeof rawMastery === "object" && !Array.isArray(rawMastery) ? rawMastery : {};
  for (const [id, rank] of Object.entries(srcM)) {
    if (!(id in TALENT_MASTERY_MAX)) continue;
    const r = clampInt(rank, 0, TALENT_MASTERY_MAX[id], 0);
    if (r < 1) continue;
    mastery[id] = r;
    spent.mastery += r;
    total += r;
  }
  return { nodes, mastery, spent, total };
}

export function emptyTalents() {
  return {
    points: 0,
    earned: 0,
    spent: emptySpent(),
    nodes: {},
    mastery: {},
    sets: [],
    activeSet: 0,
    equipped: [null, null, null, null],
    respecs: 0,
    shopSkills: [],
    skillLevels: {},
  };
}

export const SKILL_PLUS_MAX = 5;

export function allSkillIds() {
  const ids = new Set([...SHOP_SKILL_IDS, ...TREE_ACTIVE_IDS]);
  Object.values(CLASS_SKILL_IDS).forEach((list) => list.forEach((id) => ids.add(id)));
  Object.values(CLASS_GROWTH_IDS).forEach((list) => list.forEach((row) => ids.add(row.id)));
  return ids;
}

export function sanitizeSkillLevels(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const allowed = allSkillIds();
  const out = {};
  for (const [id, lv] of Object.entries(src)) {
    if (typeof id !== "string" || !allowed.has(id)) continue;
    const n = clampInt(lv, 0, SKILL_PLUS_MAX, 0);
    out[id] = n;
  }
  return out;
}

function clampInt(value, min, max, fallback = 0) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function unlockedClassSkillIds(player) {
  if (!player || typeof player !== "object") return [];
  const classId = player.classId;
  const ids = [...(CLASS_SKILL_IDS[classId] || [])];
  let rankIndex = RANK_NAMES.indexOf(player.rank || "Искра");
  if (rankIndex < 0) rankIndex = 0;
  (CLASS_GROWTH_IDS[classId] || []).forEach((row, i) => {
    const need = RANK_NAMES.indexOf(row.rank);
    // первый приём Элара дарит в прологе, ещё до ранга
    if (i === 0 || (need >= 0 && rankIndex >= need)) ids.push(row.id);
  });
  return ids;
}

export function allowedLoadoutIds(player, talents) {
  const allowed = new Set(unlockedClassSkillIds(player));
  const nodes = talents && talents.nodes && typeof talents.nodes === "object" ? talents.nodes : {};
  for (const id of TREE_ACTIVE_IDS) {
    if ((Number(nodes[id]) || 0) > 0) allowed.add(id);
  }
  const shop = talents && Array.isArray(talents.shopSkills) ? talents.shopSkills : [];
  for (const id of shop) {
    if (typeof id === "string" && SHOP_SKILL_IDS.has(id)) allowed.add(id);
  }
  return allowed;
}

export function defaultLoadoutIds(player, talents) {
  const allowed = allowedLoadoutIds(player, talents);
  const classIds = unlockedClassSkillIds(player).filter((id) => allowed.has(id));
  const shared = [];
  for (const id of TREE_ACTIVE_IDS) {
    if (allowed.has(id) && !classIds.includes(id) && !shared.includes(id)) shared.push(id);
  }
  const shop = talents && Array.isArray(talents.shopSkills) ? talents.shopSkills : [];
  for (const id of shop) {
    if (allowed.has(id) && !classIds.includes(id) && !shared.includes(id)) shared.push(id);
  }
  const ids = [...classIds, ...shared].slice(0, EQUIP_SLOT_COUNT);
  while (ids.length < EQUIP_SLOT_COUNT) ids.push(null);
  return ids;
}

export function sanitizeLoadout(player, talents) {
  const allowed = allowedLoadoutIds(player, talents);
  const raw = Array.isArray(talents.equipped) ? talents.equipped : [];
  const unique = [];
  const seen = new Set();
  for (const id of raw) {
    if (typeof id === "string" && allowed.has(id) && !seen.has(id)) {
      unique.push(id);
      seen.add(id);
    }
  }
  const needsMigrate = talents.loadoutV !== 1;
  if (needsMigrate) {
    talents.equipped = defaultLoadoutIds(player, talents);
  } else {
    while (unique.length < EQUIP_SLOT_COUNT) unique.push(null);
    talents.equipped = unique.slice(0, EQUIP_SLOT_COUNT);
  }
  talents.loadoutV = 1;
  return talents.equipped;
}

export function sanitizeTalents(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const player = data.player;
  if (!player || typeof player !== "object" || Array.isArray(player)) return data;
  const src = player.talents && typeof player.talents === "object" && !Array.isArray(player.talents)
    ? player.talents
    : {};
  const out = emptyTalents();
  const earned = talentPointsEarned(player.level);
  const tree = cleanTree(src.nodes, src.mastery, player.classId);
  out.earned = earned;
  if (tree.total > earned) {
    out.points = earned;
  } else {
    out.nodes = tree.nodes;
    out.mastery = tree.mastery;
    out.spent = tree.spent;
    out.points = earned - tree.total;
  }
  // запасные наборы талантов: свой расклад узлов, мастерства и умений
  out.activeSet = clampInt(src.activeSet, 0, Math.max(0, TALENT_SET_COUNT - 1), 0);
  const rawSets = Array.isArray(src.sets) ? src.sets.slice(0, TALENT_SET_COUNT) : [];
  out.sets = rawSets.map((set) => {
    if (!set || typeof set !== "object" || Array.isArray(set)) return null;
    const t = cleanTree(set.nodes, set.mastery, player.classId);
    if (t.total > earned) return null;
    const eq = Array.isArray(set.equipped) ? set.equipped.filter((id) => id === null || typeof id === "string").slice(0, EQUIP_SLOT_COUNT) : [];
    return { nodes: t.nodes, mastery: t.mastery, equipped: eq };
  });
  const shop = Array.isArray(src.shopSkills)
    ? [...new Set(src.shopSkills.filter((id) => typeof id === "string" && SHOP_SKILL_IDS.has(id)))]
    : [];
  out.shopSkills = shop;
  out.respecs = clampInt(src.respecs, 0, 99, 0);
  out.skillLevels = sanitizeSkillLevels(src.skillLevels);
  out.equipped = Array.isArray(src.equipped) ? src.equipped.slice() : [];
  if (src.loadoutV === 1) out.loadoutV = 1;
  sanitizeLoadout(player, out);
  player.talents = out;
  return data;
}

export function resetTalents(data) {
  if (!data || typeof data !== "object") return data;
  if (!data.player || typeof data.player !== "object") return data;
  const prev = data.player.talents && typeof data.player.talents === "object" ? data.player.talents : {};
  const out = emptyTalents();
  out.earned = talentPointsEarned(data.player.level);
  out.points = out.earned;
  out.shopSkills = Array.isArray(prev.shopSkills)
    ? [...new Set(prev.shopSkills.filter((id) => typeof id === "string" && SHOP_SKILL_IDS.has(id)))]
    : [];
  out.respecs = clampInt(prev.respecs, 0, 99, 0);
  out.skillLevels = sanitizeSkillLevels(prev.skillLevels);
  const rawEquip = Array.isArray(prev.equipped) ? prev.equipped : [];
  const equipped = [];
  const seen = new Set();
  const shopSet = new Set(out.shopSkills);
  const classIds = new Set(unlockedClassSkillIds(data.player));
  for (const id of rawEquip) {
    if (equipped.length >= EQUIP_SLOT_COUNT) break;
    if (typeof id !== "string" || seen.has(id)) continue;
    if (shopSet.has(id) || classIds.has(id)) {
      equipped.push(id);
      seen.add(id);
    }
  }
  while (equipped.length < EQUIP_SLOT_COUNT) equipped.push(null);
  out.equipped = equipped;
  out.loadoutV = 1;
  data.player.talents = out;
  return data;
}
