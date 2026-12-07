// Ловит поломку клиента: каждый встроенный <script> должен разбираться без ошибок, а крупные блоки не должны дублироваться.
import { readFileSync } from "node:fs";
import vm from "node:vm";
let failed = 0;
const ok = (c, n) => { if (c) console.log("ok  ", n); else { console.log("FAIL", n); failed += 1; } };
for (const file of ["public/index.html", "public/shell.html"]) {
  const html = readFileSync(new URL("../" + file, import.meta.url), "utf8");
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.trim());
  let good = true;
  for (const code of scripts) {
    try { new vm.Script(code); } catch (e) { good = false; console.log("  ", file, e.message); }
  }
  ok(good, file + ": inline scripts parse");
}
const game = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
ok((game.match(/^const ART_VERSION\b/gm) || []).length === 1, "ART_VERSION declared once");
ok((game.match(/^const Sound = \{/gm) || []).length === 1, "Sound declared once");
if (failed) process.exit(1);
