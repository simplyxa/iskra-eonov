// Аватары игроков: набор по классу и полу, проверка выбора и выдача в чате/форуме.
import { avatarOptions, resolveAvatar, avatarAllowed, defaultAvatar, rowAvatar } from "../src/avatars.js";
import { createMemoryStore as chatMem, postWorldChat, getWorldChat } from "../src/world-chat.js";
import { createMemoryStore as forumMem, postThread, renderThread } from "../src/forum.js";
import fs from "node:fs";

let failed = 0;
function check(name, cond) {
  if (cond) console.log("ok  ", name);
  else { failed += 1; console.error("FAIL", name); }
}

check("3 options per class and gender", avatarOptions("guardian", "male").length === 3 && avatarOptions("star_priest", "female").join() === "star_priest_f_1,star_priest_f_2,star_priest_f_3");
check("unknown class has no options", avatarOptions("wizard", "male").length === 0 && defaultAvatar("wizard", "male") === null);
check("default is variant 1", defaultAvatar("dawn_blade", "female") === "dawn_blade_f_1" && defaultAvatar("dawn_blade") === "dawn_blade_m_1");
check("own variant kept", resolveAvatar("void_herald_f_3", "void_herald", "female") === "void_herald_f_3");
check("other class rejected", !avatarAllowed("guardian_m_2", "ether_shadow", "male") && resolveAvatar("guardian_m_2", "ether_shadow", "male") === "ether_shadow_m_1");
check("other gender rejected", resolveAvatar("guardian_f_2", "guardian", "male") === "guardian_m_1");
check("junk rejected", resolveAvatar("../../etc", "guardian", "female") === "guardian_f_1" && resolveAvatar(42, "guardian", "male") === "guardian_m_1");
check("row helper", rowAvatar({ av: null, av_class: "star_priest", av_gender: "female" }) === "star_priest_f_1" && rowAvatar({ av: "x" }) === null);

let missing = [];
for (const c of ["guardian", "void_herald", "dawn_blade", "star_priest", "ether_shadow"]) {
  for (const g of ["male", "female"]) for (const id of avatarOptions(c, g)) {
    const f = new URL(`../public/art/avatar_${id}.webp`, import.meta.url);
    if (!fs.existsSync(f) || fs.statSync(f).size > 40 * 1024) missing.push(id);
  }
}
check("all 30 portraits exist and are small", missing.length === 0);

const P1 = "00000000-0000-4000-8000-000000000001", P2 = "00000000-0000-4000-8000-000000000002";
const chat = chatMem({ players: [
  { id: P1, name: "Аэлин", classId: "void_herald", gender: "female", avatar: "void_herald_f_2" },
  { id: P2, name: "Брам", classId: "guardian", gender: "male", avatar: "dawn_blade_m_1" },
] });
await postWorldChat(chat, { playerId: P1, text: "привет" });
await postWorldChat(chat, { playerId: P2, text: "здорово", now: new Date(Date.now() + 5000) });
const msgs = (await getWorldChat(chat, { playerId: P1 })).messages;
check("chat returns chosen avatar", msgs[0].avatar === "void_herald_f_2");
check("chat falls back for foreign avatar", msgs[1].avatar === "guardian_m_1");

const forum = forumMem({ players: [{ id: P1, name: "Аэлин", classId: "void_herald", gender: "female", avatar: "void_herald_f_3" }] });
const th = await postThread(forum, { playerId: P1, category: "guides", title: "Тема про сферы", text: "Текст первого сообщения темы." });
const posts = await forum.listPosts(th.id, 0, 10);
check("forum posts carry avatar", posts[0].avatar === "void_herald_f_3");
const html = renderThread({ headers: { host: "x" } }, await forum.getThread(th.id), posts, 1, 1);
check("forum page shows avatar", html.includes('src="/art/avatar_void_herald_f_3.webp"'));

if (failed) { console.error(failed + " avatar test(s) failed"); process.exit(1); }
console.log("all avatar tests passed");
