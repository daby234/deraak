/**
 * تجهيز حساب إشرافي تجريبي جاهز لاختبار التحقق بخطوتين — v3.3.5
 * الاستخدام: bun scripts/setup-test-mod.ts [base]
 * قابل لإعادة التشغيل: يمحو إعدادات 2FA السابقة ويولّد رموزاً احتياطية جديدة.
 */
import { PrismaClient } from "@prisma/client";
import { totpCode } from "@/lib/auth/totp";

const BASE = process.argv[2] ?? "http://localhost:3000";
const db = new PrismaClient();
const USER = "qamod";
const PASS = "Deraak-Test-2026!Shield";
const IP = "10.0.0.9";

async function api(path: string, opts: { method?: string; body?: unknown; cookie?: string } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(opts.cookie ? { Cookie: opts.cookie } : {}),
      "X-Forwarded-For": IP,
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { res, json, cookie: (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ") };
}

let user = await db.user.findUnique({ where: { username: USER } });
if (!user) {
  const r = await api("/api/auth/register", { body: { name: "قائد اختبار الإشراف", username: USER, password: PASS } });
  if (!r.json?.user?.id) throw new Error(`التسجيل فشل: ${JSON.stringify(r.json)}`);
  user = await db.user.findUnique({ where: { id: r.json.user.id } });
  console.log(`✓ سُجّل الحساب ${USER}`);
} else {
  console.log(`✓ الحساب ${USER} موجود مسبقاً`);
}

// غرفة نظيفة: مشرف + بلا أي 2FA سابق + رموز احتياطية قديمة محذوفة
await db.backupCode.deleteMany({ where: { userId: user!.id } });
await db.user.update({
  where: { id: user!.id },
  data: {
    role: "moderator",
    status: "active",
    totpSecretEnc: null,
    totpEnabledAt: null,
    totpLastCodeHash: null,
    totpFailCount: 0,
    totpLockUntil: null,
  },
});
await db.userSession.updateMany({ where: { userId: user!.id, revokedAt: null }, data: { revokedAt: new Date() } });
console.log("✓ رُقّي إلى moderator ومُسحت أي 2FA وجلسات سابقة");

const lm = await api("/api/auth/login", { body: { identifier: USER, password: PASS } });
if (lm.json?.needsTotpSetup !== true) throw new Error(`الدخول لم يطلب تهيئة 2FA: ${JSON.stringify(lm.json)}`);
console.log("✓ الإلزام يعمل: الدخول أعاد needsTotpSetup بلا جلسة");

const su = await api("/api/auth/2fa/setup", { body: { setupToken: lm.json.setupToken } });
if (!su.json?.secret) throw new Error(`بدء التفعيل فشل: ${JSON.stringify(su.json)}`);
console.log(`✓ بدء التفعيل: QR=${su.json.qrDataUrl ? "متوفر (" + String(su.json.qrDataUrl).length + " حرفاً)" : "غير متوفر"}`);

const cf = await api("/api/auth/2fa/confirm", { body: { setupToken: lm.json.setupToken, code: totpCode(su.json.secret) } });
if (!cf.json?.backupCodes) throw new Error(`التأكيد فشل: ${JSON.stringify(cf.json)}`);
console.log(`✓ التفعيل اكتمل — الجلسة صدرت: ${!!cf.cookie}`);

const sess = await api("/api/auth/session", { cookie: cf.cookie });
console.log(`✓ فحص الجلسة: ${sess.json?.user?.username ?? "ميتة"} (دور: ${sess.json?.user?.role ?? "-"})`);
await api("/api/auth/logout", { method: "POST", cookie: cf.cookie });

const rep = await fetch(`${BASE}/api/reports?limit=25`).then((r) => r.json()).catch(() => null);
console.log(`✓ الموجز العام يحتوي ${(rep?.reports?.length ?? 0)} بلاغاً معروضاً (الإجمالي: ${rep?.total ?? "?"})`);

console.log("\n═══ رموز احتياطية جاهزة للاختبار (كل واحدة تعمل مرة واحدة) ═══");
for (const c of cf.json.backupCodes as string[]) console.log("  " + c);
console.log(`\nبيانات الدخول الإشرافي: ${USER} / ${PASS}`);
await db.$disconnect();
