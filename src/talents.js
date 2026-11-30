export const TALENT_NODE_MAX = {
  might_power: 3,
  might_crit: 3,
  might_haste: 3,
  might_wound: 2,
  might_predatory: 1,
  might_rupture: 1,
  might_onslaught: 1,
  stout_vital: 3,
  stout_guard: 3,
  stout_dodge: 3,
  stout_iron: 2,
  stout_secondwind: 1,
  stout_barrier: 1,
  stout_stance: 1,
  ether_will: 3,
  ether_pool: 3,
  ether_mend: 2,
  ether_duration: 2,
  ether_siphon: 1,
  ether_surge: 1,
  ether_nova: 1,
};

export const TALENT_NODE_IDS = new Set(Object.keys(TALENT_NODE_MAX));

export const SHOP_SKILL_IDS = new Set(["void_curse", "second_breath", "aeon_blade"]);

export const TREE_ACTIVE_IDS = new Set([
  "might_rupture",
  "might_onslaught",
  "stout_barrier",
  "stout_stance",
  "ether_surge",
  "ether_nova",
]);

export const EQUIP_SLOT_COUNT = 4;

export const RANK_NAMES = ["Искра", "Уголь", "Пламя", "Маяк", "Созвездие"];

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

export function emptyTalents() {
  return {
    points: 0,
    earned: 0,
    spent: { might: 0, stout: 0, ether: 0 },
    nodes: {},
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

function branchOf(id) {
  const prefix = String(id).split("_")[0];
  return prefix === "might" || prefix === "stout" || prefix === "ether" ? prefix : null;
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
  for (const row of (CLASS_GROWTH_IDS[classId] || [])) {
    const need = RANK_NAMES.indexOf(row.rank);
    if (need >= 0 && rankIndex >= need) ids.push(row.id);
  }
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
  const rawNodes = src.nodes && typeof src.nodes === "object" && !Array.isArray(src.nodes) ? src.nodes : {};
  const nodes = {};
  const spent = { might: 0, stout: 0, ether: 0 };
  let spentTotal = 0;
  for (const [id, rank] of Object.entries(rawNodes)) {
    if (!TALENT_NODE_IDS.has(id)) continue;
    const max = TALENT_NODE_MAX[id] || 1;
    const r = clampInt(rank, 0, max, 0);
    if (r < 1) continue;
    const branch = branchOf(id);
    if (!branch) continue;
    nodes[id] = r;
    spent[branch] += r;
    spentTotal += r;
  }
  out.earned = earned;
  if (spentTotal > earned) {
    out.nodes = {};
    out.spent = { might: 0, stout: 0, ether: 0 };
    out.points = earned;
  } else {
    out.nodes = nodes;
    out.spent = spent;
    out.points = earned - spentTotal;
  }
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
