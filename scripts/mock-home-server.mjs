import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../public");
const port = Number(process.env.PORT || 8765);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".svg": "image/svg+xml",
};

const events = {
  events: [
    { id: "e1", kind: "event", title: "Искра над площадью", body: "Над обелиском сгущаются знамения. Скоро откроются новые испытания.", icon: "ui_event", active: true, sortOrder: 10 },
    { id: "e2", kind: "event", title: "Хор молний", body: "По рунам башни пробегает золотая дуга.", icon: "ui_event", active: true, sortOrder: 20 },
  ],
  promotions: [
    { id: "p1", kind: "promo", title: "Эфирный прилив", body: "В эти сутки площадь щедрее обычного.", icon: "ui_promo", active: true, sortOrder: 20 },
  ],
};

const server = http.createServer((req, res) => {
  const parsed = new URL(req.url || "/", "http://127.0.0.1");
  const pth = parsed.pathname;
  const json = (code, body) => {
    res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  if (pth === "/api/version") return json(200, { label: "Skyumbra v1.dev", art: "dev", version: "dev" });
  if (pth === "/api/events") return json(200, events);
  if (pth === "/api/announcements") return json(200, { message: null, createdAt: null });
  if (pth === "/api/auth/providers") return json(200, { providers: [] });
  let filePath = pth === "/" || pth === "/play" || pth === "/play/" ? "/index.html" : pth;
  filePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, "");
  const full = path.join(root, filePath);
  if (!full.startsWith(root)) {
    res.writeHead(403);
    return res.end("forbidden");
  }
  fs.readFile(full, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("not found");
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log("mock home server on", port);
});
