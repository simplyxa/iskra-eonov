import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import pg from "pg";
import { randomUUID } from "crypto";

dotenv.config();

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: "1mb" }));

// --- Database ---
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false,
});

async function initDb() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS players (
        id UUID PRIMARY KEY,
        name TEXT NOT NULL,
        class_id TEXT NOT NULL,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    console.log("DB ready");
  } finally {
    client.release();
  }
}

// --- Routes ---

app.get("/", (req, res) => {
  res.json({
    name: "Искра Эонов API",
    status: "ok",
    version: "0.1.0",
  });
});

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

// Создать / сохранить персонажа
app.post("/api/save", async (req, res) => {
  try {
    const { playerId, name, classId, data } = req.body;

    if (!name || !classId || !data) {
      return res.status(400).json({ error: "name, classId and data are required" });
    }

    const id = playerId || randomUUID();

    await pool.query(
      `INSERT INTO players (id, name, class_id, data, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         class_id = EXCLUDED.class_id,
         data = EXCLUDED.data,
         updated_at = NOW()`,
      [id, name, classId, data]
    );

    res.json({ success: true, playerId: id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to save" });
  }
});

// Загрузить персонажа
app.get("/api/load/:playerId", async (req, res) => {
  try {
    const { playerId } = req.params;
    const result = await pool.query(
      `SELECT id, name, class_id, data, updated_at FROM players WHERE id = $1`,
      [playerId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Player not found" });
    }

    const row = result.rows[0];
    res.json({
      playerId: row.id,
      name: row.name,
      classId: row.class_id,
      data: row.data,
      updatedAt: row.updated_at,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to load" });
  }
});

// Простой список (для отладки)
app.get("/api/players", async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, class_id, updated_at FROM players ORDER BY updated_at DESC LIMIT 50`
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to list" });
  }
});

// --- Start ---
initDb()
  .then(() => {
    app.listen(port, "0.0.0.0", () => {
      console.log(`Server running on port ${port}`);
    });
  })
  .catch((err) => {
    console.error("Failed to init DB", err);
    process.exit(1);
  });
