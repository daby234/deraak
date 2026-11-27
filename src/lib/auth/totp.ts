import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * TOTP — RFC 6238 (HMAC-SHA1، 6 أرقام، خطوة 30 ثانية) بلا تبعيات خارجية.
 * نفس ما تنتجه Google Authenticator / Authy عند إدخال السر بصيغة base32.
 * التحقق يقبل نافذة ±1 خطوة (انحراف ساعة الهاتف) بمقارنة زمنية-ثابتة.
 */

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SEC = 30;

/** سر جديد بصيغة base32 — 20 بايت = 160 بت إنتروبيا (معيار المورّدين) */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** رمز TOTP لخطوة زمنية محددة (افتراضياً الخطوة الحالية) */
export function totpCode(secretB32: string, timeStep?: number): string {
  const step = timeStep ?? Math.floor(Date.now() / 1000 / STEP_SEC);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac("sha1", base32Decode(secretB32)).update(buf).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[off] & 0x7f) << 24) | ((hmac[off + 1] & 0xff) << 16) | ((hmac[off + 2] & 0xff) << 8) | (hmac[off + 3] & 0xff);
  return String(bin % 1_000_000).padStart(6, "0");
}

export interface TotpVerifyResult {
  ok: boolean;
  /** الخطوة المطابِقة — تُستخدم لحفظ بصمة الرمز ومنع إعادة استخدامه */
  step: number | null;
}

/** تحقق بنافذة ±window خطوات — مقارنة زمنية-ثابتة لكل مرشح */
export function verifyTotp(secretB32: string, code: string, window = 1): TotpVerifyResult {
  const clean = code.replace(/\D/g, "");
  if (clean.length !== 6) return { ok: false, step: null };
  const now = Math.floor(Date.now() / 1000 / STEP_SEC);
  const guess = Buffer.from(clean, "utf8");
  for (let d = -window; d <= window; d++) {
    const candidate = Buffer.from(totpCode(secretB32, now + d), "utf8");
    if (candidate.length === guess.length && timingSafeEqual(candidate, guess)) {
      return { ok: true, step: now + d };
    }
  }
  return { ok: false, step: null };
}

/** رابط otpauth:// القياسي — تُبني منه QR تطبيقات المصادقة */
export function otpauthUri(secretB32: string, account: string, issuer = "Deraak"): string {
  const label = encodeURIComponent(`${issuer}:${account || "user"}`);
  const params = new URLSearchParams({ secret: secretB32, issuer, algorithm: "SHA1", digits: "6", period: "30" });
  return `otpauth://totp/${label}?${params.toString()}`;
}
