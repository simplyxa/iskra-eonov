import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { randomUUID } from "crypto";
import { neon } from "@neondatabase/serverless";
import dotenv from "dotenv";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "..", "public");

function ensureGameHtml() {
  const target = path.join(publicDir, "index.html");
  try {
    const cur = fs.readFileSync(target, "utf8");
    if (cur.length > 10000 && cur.includes("API_BASE")) return;
  } catch {}
  try {
    let html = "";
    for (let i = 0; i < 10; i++) {
      const part = path.join(publicDir, `part${i}.txt`);
      if (!fs.existsSync(part)) break;
      html += fs.readFileSync(part, "utf8");
    }
    if (html.length > 1000) {
      fs.writeFileSync(target, html);
      console.log("Assembled game HTML", html.length);
    }
  } catch (e) {
    console.error("Game assemble failed", e);
  }
}
ensureGameHtml();

const port = process.env.PORT || 3000;
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const sql = neon(databaseUrl);

async function initDb() {
  await sql`
    CREATE TABLE IF NOT EXISTS players (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL,
      class_id TEXT NOT NULL,
      data JSONB NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  console.log("DB ready");
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const reqPath = url.pathname;
  const method = req.method || "GET";

  if (method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    return res.end();
  }

  try {
    if (method === "GET" && reqPath === "/") {
      return send(res, 200, {
        name: "Искра Эонов API",
        status: "ok",
        version: "0.2.0",
        play: "/play",
      });
    }

    if (method === "GET" && reqPath === "/health") {
      const rows = await sql`SELECT 1 as ok`;
      return send(res, 200, { status: "ok", db: rows[0]?.ok === 1 });
    }

    if (method === "POST" && reqPath === "/api/save") {
      const body = await readBody(req);
      const { playerId, name, classId, data } = body;
      if (!name || !classId || !data) {
        return send(res, 400, { error: "name, classId and data are required" });
      }
      const id = playerId || randomUUID();
      await sql`
        INSERT INTO players (id, name, class_id, data, updated_at)
        VALUES (${id}, ${name}, ${classId}, ${data}, NOW())
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          class_id = EXCLUDED.class_id,
          data = EXCLUDED.data,
          updated_at = NOW()
      `;
      return send(res, 200, { success: true, playerId: id });
    }

    if (method === "GET" && reqPath.startsWith("/api/load/")) {
      const playerId = reqPath.slice("/api/load/".length);
      const rows = await sql`
        SELECT id, name, class_id, data, updated_at
        FROM players WHERE id = ${playerId}
      `;
      if (!rows.length) {
        return send(res, 404, { error: "Player not found" });
      }
      const row = rows[0];
      return send(res, 200, {
        playerId: row.id,
        name: row.name,
        classId: row.class_id,
        data: row.data,
        updatedAt: row.updated_at,
      });
    }

    if (method === "GET" && reqPath === "/api/players") {
      const rows = await sql`
        SELECT id, name, class_id, updated_at
        FROM players ORDER BY updated_at DESC LIMIT 50
      `;
      return send(res, 200, rows);
    }

    if (method === "GET" && (reqPath === "/play" || reqPath === "/play/" || reqPath === "/game" || reqPath === "/play/index.html")) {
      try {
        ensureGameHtml();
        const html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        return res.end(html);
      } catch (e) {
        return send(res, 404, { error: "Game file not found", detail: String(e.message || e) });
      }
    }

    send(res, 404, { error: "Not found" });
  } catch (err) {
    console.error(err);
    send(res, 500, { error: "Internal error", detail: String(err.message || err) });
  }
});

initDb()
  .then(() => {
    server.listen(port, "0.0.0.0", () => {
      console.log(`Server running on port ${port}`);
    });
  })
  .catch((err) => {
    console.error("Failed to init DB", err);
    process.exit(1);
  });
