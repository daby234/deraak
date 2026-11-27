#!/usr/bin/env node
/**
 * توليد أسرار الإنتاج الإلزامية لإصلاح v3.3.6 وإضافتها إلى .env — بلا طباعة أي قيمة.
 * ADMIN_KEY / ABUSE_ADMIN_KEY: 32 حرف hex (128 بت) لمفاتيح الخوادم الانتقالية.
 * AUTHORITY_KEY: 24 حرفاً من أبجدية بلا متشابهات (يُدخل يدوياً في بوابة الجهة).
 * BLACKMAIL_SALT: 64 hex (256 بت) لملح الهاش v2.
 * ملاحظة: BLACKMAIL_LEGACY_SALT (ملح التوافق مع صفوف ما قبل الترقية) لا يولَّد
 * هنا ولا يُضبط للتثبيتات الجديدة أصلاً — تضبطه يدوياً في .env فقط عند وجود
 * بيانات حية من نسخة قديمة، بقيمة ملحها السابق المعروف لدى مشغّل النشر.
 * المعرف idempotent: لا يعيد التوليد إن كان المتغير مضبوطاً أصلاً.
 */
import { readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";

const ENV = ".env";
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function genHex(n) { return randomBytes(n).toString("hex"); }
function genAlpha(n) {
  const b = randomBytes(n);
  let s = "";
  for (const x of b) s += ALPHABET[x % ALPHABET.length];
  return s;
}

const entries = [
  ["ADMIN_KEY", genHex(16)],
  ["ABUSE_ADMIN_KEY", genHex(16)],
  ["AUTHORITY_KEY", genAlpha(24)],
  ["BLACKMAIL_SALT", genHex(32)],
];

let current = existsSync(ENV) ? readFileSync(ENV, "utf8") : "";
const have = new Set(
  current.split("\n").map((l) => l.split("=")[0]?.trim()).filter(Boolean)
);

let added = 0;
let out = "";
for (const [k, v] of entries) {
  if (have.has(k)) {
    out += `  = ${k} موجود أصلاً — لم يُلمس\n`;
    continue;
  }
  appendFileSync(ENV, `\n${k}=${v}`, "utf8");
  added++;
  out += `  ✓ ${k} أُضيف (${v.length} حرفاً)\n`;
}
console.log(`تم — ${added} سراً جديداً في .env (القيم لا تُطبع):`);
console.log(out);
