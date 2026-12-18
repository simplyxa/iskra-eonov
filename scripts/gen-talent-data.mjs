// Собирает из клиента (public/index.html) полный список узлов талантов, мастерства и умений
// и пишет src/talent-data.json, по которому сервер проверяет сохранения.
// Запуск: node scripts/gen-talent-data.mjs        (записать)
//         node scripts/gen-talent-data.mjs --check (упасть, если файл устарел)
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "public/index.html"), "utf8");
const start = html.indexOf("const TALENT_BRANCHES = [");
const shopStart = html.indexOf("const SKILL_SHOP = {");
const shopEnd = html.indexOf("\n};", shopStart) + 3;
if (start < 0 || shopStart < 0) throw new Error("talent definitions not found in index.html");
const code = html.slice(start, shopEnd) + `
;globalThis.__out = (() => {
  const nodes = {};
  const treeActive = [];
  TALENT_BRANCHES.forEach((b) => (TALENT_TREE[b.id] || []).forEach((n) => {
    nodes[n.id] = { max: n.ranks, branch: b.id };
    if (n.skill) treeActive.push(n.skill.id);
  }));
  TALENT_HYBRID.forEach((n) => { nodes[n.id] = { max: n.ranks, branch: "hybrid" }; });
  const classNodes = {};
  Object.keys(CLASS_TALENTS).forEach((cid) => {
    classNodes[cid] = classTalentNodes(cid).map((n) => ({ id: n.id, max: n.ranks }));
  });
  const mastery = {};
  TALENT_MASTERY.forEach((m) => { mastery[m.id] = m.max; });
  const shop = [...new Set(SKILL_SHOP.skills.map((s) => s.id))];
  return { nodes, classNodes, mastery, treeActive, shop, sets: TALENT_SETS, spentKeys: TALENT_SPENT_KEYS };
})();`;
const ctx = {};
vm.createContext(ctx);
vm.runInContext(code, ctx);
const json = JSON.stringify(ctx.__out, null, 1) + "\n";
const file = path.join(root, "src/talent-data.json");
if (process.argv.includes("--check")) {
  const cur = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (cur !== json) {
    console.error("src/talent-data.json устарел: запустите node scripts/gen-talent-data.mjs");
    process.exit(1);
  }
  console.log("talent-data.json актуален");
} else {
  fs.writeFileSync(file, json);
  console.log("записано", Object.keys(ctx.__out.nodes).length, "узлов");
}
