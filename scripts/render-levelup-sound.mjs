import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
async function loadPlaywright() {
  const tries = [
    process.env.PLAYWRIGHT_PATH,
    "playwright",
    "/home/box/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.js"
  ].filter(Boolean);
  const errors = [];
  for (const id of tries) {
    try { return await import(id); } catch (err) { errors.push(String(err && err.message || err)); }
  }
  throw new Error("Need playwright to render the preview. " + errors.join(" | "));
}
const pkg = await loadPlaywright();
const chromium = pkg.chromium || (pkg.default && pkg.default.chromium) || pkg.default;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public");
const outDir = process.argv[2] || "/workspace/aeonira-pr-screenshots";
const port = 8797;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
};
function decorate(buf, ext) {
  if (ext !== ".html" && ext !== ".js") return buf;
  return Buffer.from(buf.toString("utf8")
    .replaceAll("__ART_VERSION__", "dev")
    .replaceAll("__CACHE_VERSION__", "dev")
    .replaceAll("__GAME_LABEL__", "Skyumbra")
    .replaceAll("__GAME_SHA__", "dev")
    .replaceAll("__GAME_VERSION__", "dev"), "utf8");
}
const server = http.createServer((req, res) => {
  const u = new URL(req.url || "/", "http://127.0.0.1");
  let pth = decodeURIComponent(u.pathname);
  if (pth === "/") pth = "/index.html";
  const full = path.normalize(path.join(root, pth));
  if (!full.startsWith(root)) { res.writeHead(403); return res.end("forbidden"); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end("not found"); }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(decorate(data, ext));
  });
});

function writeWav(file, samples, sr) {
  const ch = 2;
  const frames = samples[0].length;
  const dataSize = frames * ch * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(ch, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * ch * 2, 28);
  buf.writeUInt16LE(ch * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      const x = Math.max(-1, Math.min(1, samples[c][i] || 0));
      buf.writeInt16LE((x * 32767) | 0, o);
      o += 2;
    }
  }
  fs.writeFileSync(file, buf);
}

await new Promise((r) => server.listen(port, "127.0.0.1", r));
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded", timeout: 20000 });
await page.waitForFunction(() => typeof Sound !== "undefined" && typeof Sound.sparkLevelUp === "function", { timeout: 20000 });
const rendered = await page.evaluate(async () => {
  const sr = 44100;
  const dur = 2.7;
  const ctx = new OfflineAudioContext(2, Math.ceil(sr * dur), sr);
  Sound.sparkLevelUp(ctx, 0, ctx.destination);
  const buf = await ctx.startRendering();
  const ch0 = Array.from(buf.getChannelData(0));
  const ch1 = buf.numberOfChannels > 1 ? Array.from(buf.getChannelData(1)) : ch0.slice();
  let peak = 0;
  for (let i = 0; i < ch0.length; i++) {
    peak = Math.max(peak, Math.abs(ch0[i]), Math.abs(ch1[i] || 0));
  }
  const scale = peak > 0 ? Math.min(1, 0.89 / peak) : 1;
  if (scale !== 1) {
    for (let i = 0; i < ch0.length; i++) {
      ch0[i] *= scale;
      ch1[i] *= scale;
    }
  }
  return { sr: buf.sampleRate, length: buf.length, peak, scale, ch0, ch1 };
});
await browser.close();
server.close();

const peak = rendered.peak;
const rms = Math.sqrt(rendered.ch0.reduce((s, x) => s + x * x, 0) / rendered.ch0.length);
console.log(JSON.stringify({ frames: rendered.length, sr: rendered.sr, peak, scale: rendered.scale, rms, dur: rendered.length / rendered.sr }));
if (!(peak > 0.05)) throw new Error("rendered audio is too quiet: peak=" + peak);
fs.mkdirSync(outDir, { recursive: true });
const wav = path.join(outDir, "levelup-sound-preview.wav");
const mp3 = path.join(outDir, "levelup-sound-preview.mp3");
writeWav(wav, [rendered.ch0, rendered.ch1], rendered.sr);
const ff = spawnSync("ffmpeg", ["-y", "-i", wav, "-codec:a", "libmp3lame", "-q:a", "4", mp3], { encoding: "utf8" });
if (ff.status !== 0) {
  console.error(ff.stderr);
  throw new Error("ffmpeg failed");
}
fs.unlinkSync(wav);
console.log("wrote", mp3, "bytes", fs.statSync(mp3).size);
