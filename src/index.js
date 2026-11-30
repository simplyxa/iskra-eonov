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
const artDir = path.resolve(publicDir, "art");
const gameFile = path.join(publicDir, "index.html");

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
  // Старые гонки сохранений плодили несколько UUID на одно имя и класс.
  // Оставляем самую свежую строку. Уникальный ключ сейва — id игрока.
  await sql`
    DELETE FROM players AS older
    USING players AS newer
    WHERE older.name = newer.name
      AND older.class_id = newer.class_id
      AND (
        older.updated_at < newer.updated_at
        OR (older.updated_at = newer.updated_at AND older.id::text < newer.id::text)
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

function serveArt(res, reqPath) {
  if (reqPath !== "/art" && !reqPath.startsWith("/art/")) return false;
  const name = path.basename(reqPath);
  // npc_mentor_elara.webp и item_health_potion.webp входят в тот же шаблон.
  if (reqPath !== "/art/" + name || !/^[a-z0-9_]+\.(webp|json)$/.test(name)) {
    send(res, 404, { error: "Not found" });
    return true;
  }
  const filePath = path.resolve(artDir, name);
  if (filePath !== artDir + path.sep + name) {
    send(res, 404, { error: "Not found" });
    return true;
  }
  let data;
  try {
    data = fs.readFileSync(filePath);
  } catch {
    send(res, 404, { error: "Not found" });
    return true;
  }
  const isWebp = name.endsWith(".webp");
  res.writeHead(200, {
    "Content-Type": isWebp ? "image/webp" : "application/json; charset=utf-8",
    "Content-Length": data.length,
    "Cache-Control": isWebp ? "public, max-age=86400" : "public, max-age=300",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(data);
  return true;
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
    if (method === "GET" && reqPath === "/api") {
      return send(res, 200, {
        name: "Aeonira API",
        status: "ok",
        version: "0.2.0",
        play: "/",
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
      const clientStamp = body.updatedAt || data.updatedAt;
      const parsed = clientStamp ? new Date(clientStamp) : new Date();
      const updatedAt = (Number.isNaN(parsed.getTime()) ? new Date() : parsed).toISOString();
      data.updatedAt = updatedAt;
      const existing = await sql`
        SELECT updated_at, name, class_id, data
        FROM players WHERE id = ${id}
      `;
      if (existing.length) {
        const serverTs = new Date(existing[0].updated_at).getTime();
        const clientTs = new Date(updatedAt).getTime();
        if (serverTs > clientTs) {
          const stored = existing[0].data || {};
          return send(res, 409, {
            error: "newer_exists",
            playerId: id,
            name: existing[0].name,
            classId: existing[0].class_id,
            data: stored,
            updatedAt: stored.updatedAt || existing[0].updated_at,
          });
        }
      }
      await sql`
        INSERT INTO players (id, name, class_id, data, updated_at)
        VALUES (${id}, ${name}, ${classId}, ${data}, ${updatedAt})
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          class_id = EXCLUDED.class_id,
          data = EXCLUDED.data,
          updated_at = EXCLUDED.updated_at
      `;
      return send(res, 200, { success: true, playerId: id, updatedAt });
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

    if (method === "GET" && (reqPath === "/" || reqPath === "/play" || reqPath === "/play/" || reqPath === "/game" || reqPath === "/play/index.html")) {
      try {
        const html = fs.readFileSync(gameFile, "utf8");
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
        });
        return res.end(html);
      } catch (e) {
        return send(res, 404, { error: "Game file not found", detail: String(e.message || e) });
      }
    }

    if (method === "GET" && serveArt(res, reqPath)) return;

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
