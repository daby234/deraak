#!/usr/bin/env bun
/**
 * مسبار v3.4.0 — يعمل بقاعدة DATABASE_URL معطوبة عمداً (يضبطها المُشغِّل
 * أو القيمة الاحتياطية أدناه) ليثبت سلوك fail-closed:
 * - المسار الصارم (المتميز): unavailable + حجب آمن.
 * - المسار العام: تخفيض موثق للذاكرة (استمرار الحماية دون تعطيل).
 */
// فرض إجباري (وليس ??): Bun يحمّل .env من مجلد المشروع تلقائياً فيعطي
// DATABASE_URL حقيقياً — والمسبار يجب أن يعمل على قاعدة معطوبة عمداً حصراً.
export {}; // وحدة TS — يلزم للـtop-level await مع الحفاظ على ترتيب env قبل الاستيراد
process.env.DATABASE_URL = "file:/nonexistent/v340-broken.db";
process.env.RATE_LIMIT_BACKEND = "db";

const { limitKeyedShared, limitKeyedSharedStrict } = await import("@/lib/auth/rate-limit");

const strict = await limitKeyedSharedStrict("v340-probe-strict", 5, 60_000);
const soft = await limitKeyedShared("v340-probe-soft", 5, 60_000);

console.log(
  JSON.stringify({
    strictUnavailable: strict.unavailable === true,
    strictAllowed: strict.allowed,
    softAllowed: soft.allowed,
  })
);
process.exit(0);
