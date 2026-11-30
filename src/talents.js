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

export const EQUIP_SLOT_COUNT = 2;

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
    equipped: [null, null],
    respecs: 0,
    shopSkills: [],
  };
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
  const allowed = new Set([...TREE_ACTIVE_IDS].filter((id) => out.nodes[id] > 0).concat(shop));
  const rawEquip = Array.isArray(src.equipped) ? src.equipped : [];
  const equipped = [null, null];
  const seen = new Set();
  for (let i = 0; i < EQUIP_SLOT_COUNT; i++) {
    const id = rawEquip[i];
    if (typeof id === "string" && allowed.has(id) && !seen.has(id)) {
      equipped[i] = id;
      seen.add(id);
    }
  }
  out.equipped = equipped;
  out.respecs = clampInt(src.respecs, 0, 99, 0);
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
  const rawEquip = Array.isArray(prev.equipped) ? prev.equipped : [];
  const equipped = [null, null];
  let slot = 0;
  const seen = new Set();
  for (const id of rawEquip) {
    if (slot >= EQUIP_SLOT_COUNT) break;
    if (typeof id === "string" && out.shopSkills.includes(id) && !seen.has(id)) {
      equipped[slot] = id;
      seen.add(id);
      slot += 1;
    }
  }
  out.equipped = equipped;
  data.player.talents = out;
  return data;
}
