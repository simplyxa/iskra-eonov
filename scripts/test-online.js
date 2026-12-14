import assert from "node:assert/strict";
import { createMemoryStore, handleOnline, ONLINE } from "../src/online.js";
const ok = (n) => console.log("ok  ", n);
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const store = createMemoryStore({ players: [{ id: A, name: "Ария", classId: "guardian" }, { id: B, name: "Бран", classId: "guardian" }] });
const isUuid = (v) => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);
async function call(pid, now) {
  let out;
  const url = new URL("http://x/api/online" + (pid ? "?playerId=" + pid : ""));
  await handleOnline({}, {}, { method: "GET", url, isUuid, store, now, send: (_q, _s, code, body) => { out = { code, body }; } });
  return out.body;
}
let t = new Date("2026-12-14T10:00:00Z");
let r = await call(null, t); assert.equal(r.count, 0); ok("empty");
r = await call(A, t); assert.equal(r.count, 1); assert.equal(r.faces[0].name, "Ария"); ok("touch");
r = await call(B, new Date(t.getTime() + 60_000)); assert.equal(r.count, 2); assert.equal(r.faces[0].name, "Бран"); ok("two online, newest first");
r = await call(null, new Date(t.getTime() + ONLINE.windowMs + 30_000)); assert.equal(r.count, 1); ok("expires");
r = await call("33333333-3333-4333-8333-333333333333", t); assert.equal(r.count, 2); assert.equal(r.faces.length, 2); ok("unknown player not counted");
