import { neon } from "@neondatabase/serverless";
import dotenv from "dotenv";
dotenv.config();

const sql = neon(process.env.DATABASE_URL);
const rows = await sql`SELECT 1 as ok, now() as ts`;
console.log("DB_OK", rows[0]);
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
const id = crypto.randomUUID();
await sql`INSERT INTO players (id, name, class_id, data) VALUES (${id}, ${"BuildTest"}, ${"dawn_blade"}, ${{level:1}})`;
const got = await sql`SELECT name FROM players WHERE id = ${id}`;
console.log("SAVE_OK", got[0].name);
await sql`DELETE FROM players WHERE id = ${id}`;
console.log("E2E_OK");
