// Готовит фоновую музыку: исходники (WAV, OGG, FLAC, MP3) -> public/music/<id>.mp3 + public/music/manifest.json.
// Запуск: node scripts/prepare-music.mjs menu=путь/к/файлу.wav day=... tavern=... winter=... night=... battle=...
// Нужен ffmpeg с libmp3lame.
//
// Что делает с каждым треком:
// 1. Меряет громкость (EBU R128) и подгоняет все треки к одному уровню простым усилением, без компрессии,
//    поэтому стык петли не портится.
// 2. Кодирует в MP3 112 кбит/с, стерео, 44,1 кГц: такой файл играет и в Safari на iPhone (OGG там ненадёжен).
// 3. Записывает в manifest.json точное число сэмплов и задержку кодера из заголовка LAME. По ним игра
//    находит начало и конец петли в разобранном звуке, даже если браузер не обрезал тишину кодера,
//    и петля идёт без щели.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "public", "music");
const RATE = 44100;
const TARGET_LUFS = -16;
const MAX_TRUE_PEAK = -1.5;
const BITRATE = "112k";
const IDS = ["menu", "day", "tavern", "winter", "night", "battle"];

const args = process.argv.slice(2);
if (!args.length) {
  console.log("usage: node scripts/prepare-music.mjs id=file ... (id: " + IDS.join(", ") + ")");
  process.exit(1);
}

function ffmpeg(argv, opts = {}) {
  return execFileSync("ffmpeg", ["-hide_banner", "-nostdin", ...argv], { maxBuffer: 1 << 30, ...opts });
}

function loudness(file) {
  const log = execFileSync("sh", ["-c", 'ffmpeg -hide_banner -nostdin -i "$1" -ac 2 -ar ' + RATE + ' -af ebur128=peak=true -f null - 2>&1', "sh", file], { maxBuffer: 1 << 28 }).toString();
  const summary = log.slice(log.lastIndexOf("Summary:"));
  const I = Number((summary.match(/I:\s+(-?[\d.]+) LUFS/) || [])[1]);
  const TP = Number((summary.match(/Peak:\s+(-?[\d.]+) dBFS/) || [])[1]);
  if (!Number.isFinite(I) || !Number.isFinite(TP)) throw new Error("no loudness for " + file);
  return { I, TP };
}

function countSamples(argv) {
  const pcm = ffmpeg([...argv, "-ac", "2", "-ar", String(RATE), "-f", "s16le", "-"], { stdio: ["ignore", "pipe", "ignore"] });
  return pcm.length / 4;
}

// Заголовок Xing/Info первого кадра: после него 9 байт строки кодера, а через 21 байт от её начала
// лежат 12 бит задержки кодера и 12 бит добивки в конце.
function lameTag(buf) {
  for (const tag of ["Info", "Xing"]) {
    const at = buf.indexOf(tag, 0, "latin1");
    if (at < 0 || at > 200) continue;
    const flags = buf.readUInt32BE(at + 4);
    let p = at + 8;
    if (flags & 1) p += 4;
    if (flags & 2) p += 4;
    if (flags & 4) p += 100;
    if (flags & 8) p += 4;
    const encoder = buf.toString("latin1", p, p + 9);
    const b = p + 21;
    const encDelay = (buf[b] << 4) | (buf[b + 1] >> 4);
    const padding = ((buf[b + 1] & 0x0f) << 8) | buf[b + 2];
    return { encoder, encDelay, padding };
  }
  return null;
}

mkdirSync(OUT, { recursive: true });
const manifestPath = path.join(OUT, "manifest.json");
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : { sampleRate: RATE, tracks: {} };
manifest.sampleRate = RATE;
manifest.tracks = manifest.tracks || {};

for (const arg of args) {
  const eq = arg.indexOf("=");
  const id = arg.slice(0, eq);
  const src = path.resolve(arg.slice(eq + 1));
  if (!IDS.includes(id) || !existsSync(src)) throw new Error("bad argument: " + arg);
  const { I, TP } = loudness(src);
  const gain = Math.min(TARGET_LUFS - I, MAX_TRUE_PEAK - TP);
  const out = path.join(OUT, id + ".mp3");
  ffmpeg(["-y", "-i", src, "-map", "0:a:0", "-map_metadata", "-1", "-af", "volume=" + gain.toFixed(2) + "dB",
    "-ac", "2", "-ar", String(RATE), "-c:a", "libmp3lame", "-b:a", BITRATE, "-write_xing", "1", out], { stdio: "ignore" });
  const samples = countSamples(["-i", src, "-map", "0:a:0"]);
  const decoded = countSamples(["-i", out]);
  const tag = lameTag(readFileSync(out));
  if (!tag) throw new Error("no LAME tag in " + out);
  const frames = (samples + tag.encDelay + tag.padding) / 1152;
  if (decoded !== samples) throw new Error(id + ": mp3 decodes to " + decoded + " samples, source has " + samples);
  if (!Number.isInteger(frames)) throw new Error(id + ": delay/padding do not add up to whole frames");
  manifest.tracks[id] = { file: id + ".mp3", samples, encDelay: tag.encDelay, padding: tag.padding };
  const kb = Math.round(readFileSync(out).length / 1024);
  console.log(id, (samples / RATE).toFixed(2) + "s", "gain " + gain.toFixed(1) + " dB", "delay " + tag.encDelay, "pad " + tag.padding, kb + " KB");
}

writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log("wrote", path.relative(ROOT, manifestPath));
