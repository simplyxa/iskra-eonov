import crypto from "crypto";
import {
  normalizeLogin,
  passwordOk,
  hashPassword,
  verifyPassword,
  verifyTelegramAuth,
  pkcePair,
  tokenMatches,
  hashToken,
  newToken,
  socialLoginHint,
  LOGIN_RE,
} from "../src/auth-crypto.js";

let failed = 0;
function check(name, cond) {
  if (cond) console.log("ok  ", name);
  else {
    failed += 1;
    console.error("FAIL", name);
  }
}

check("login accepts valid", !!normalizeLogin("Ion_17"));
check("login is case-insensitive key", normalizeLogin("Ion_17").key === "ion_17");
check("login rejects short", normalizeLogin("ab") === null);
check("login rejects symbols", normalizeLogin("bad-login") === null);
check("login rejects 25 chars", normalizeLogin("a".repeat(25)) === null);
check("password min 8", passwordOk("12345678") && !passwordOk("1234567"));

const token = newToken();
check("token matches itself", tokenMatches(token, hashToken(token)));
check("token rejects other", !tokenMatches(newToken(), hashToken(token)));

const { verifier, challenge } = pkcePair();
const again = crypto.createHash("sha256").update(verifier).digest("base64url");
check("pkce challenge", challenge === again && verifier.length >= 32);

const { salt, hash } = await hashPassword("correct-horse");
check("scrypt verifies good password", await verifyPassword("correct-horse", salt, hash));
check("scrypt rejects bad password", !(await verifyPassword("wrong-horse!!", salt, hash)));
check("scrypt rejects empty", !(await verifyPassword("", salt, hash)));

const botToken = "123456:ABC-DEF-test-token";
const fields = {
  id: "4242",
  first_name: "Ион",
  username: "simplyxa",
  auth_date: String(Math.floor(Date.now() / 1000) - 30),
};
const checkString = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
const secret = crypto.createHash("sha256").update(botToken).digest();
const goodHash = crypto.createHmac("sha256", secret).update(checkString).digest("hex");
const good = await Promise.resolve(verifyTelegramAuth({ ...fields, hash: goodHash }, botToken));
check("telegram accepts valid hash", good.ok === true && good.id === "4242");
const bad = verifyTelegramAuth({ ...fields, hash: "0".repeat(64) }, botToken);
check("telegram rejects bad hash", bad.ok === false);
const stale = verifyTelegramAuth(
  { ...fields, auth_date: String(Math.floor(Date.now() / 1000) - 200000), hash: goodHash },
  botToken
);
check("telegram rejects stale auth_date", stale.ok === false && stale.error === "expired");
check("social login format", LOGIN_RE.test(socialLoginHint("telegram", "SimplyXa!")) && socialLoginHint("telegram", "SimplyXa!").startsWith("tg_"));

if (failed) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log("\nall tests passed");
