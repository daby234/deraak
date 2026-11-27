/**
 * probe-argon2.ts — مسبار تشخيصي (v3.6.1): أي ثنائية argon2 يحمّلها كل سياق،
 * ولماذا يفشل غلاف verifyPassword تحت Bun رغم صحة الهاش.
 */
import { verify as pkgVerify } from "@node-rs/argon2";
import { createRequire } from "node:module";
import { hashPassword, verifyPassword } from "@/lib/auth/password";

const require2 = createRequire(import.meta.url);
const pw = "test-password-361";

(async () => {
  const h = await hashPassword(pw);
  const buf = Buffer.from(pw.normalize("NFKC"), "utf8");
  try { console.log("pkg(@node-rs/argon2):", await pkgVerify(h, buf)); }
  catch (e) { console.log("pkg threw:", String(e).slice(0, 120)); }
  try { const g = require2("@node-rs/argon2-linux-x64-gnu"); console.log("gnu:", await g.verify(h, buf)); }
  catch (e) { console.log("gnu threw:", String(e).slice(0, 120)); }
  try { const m = require2("@node-rs/argon2-linux-x64-musl"); console.log("musl:", await m.verify(h, buf)); }
  catch (e) { console.log("musl threw:", String(e).slice(0, 120)); }
  console.log("wrapper:", await verifyPassword(h, pw));
  process.exit(0);
})();
