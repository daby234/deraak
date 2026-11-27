import { db } from "@/lib/db";
import { ipHash, encryptIp, clientIpFrom, validIpOrNull, maskIp } from "./ip";
import type { NextRequest } from "next/server";
import { createHmac, randomBytes } from "node:crypto";

/**
 * تحديد معدل المصادقة + سجل المحاولات — ضد التخمين وتعداد المستخدمين.
 * - الافتراضي: نوافذ منزلقة في الذاكرة (نشر مثيل واحد).
 * - RATE_LIMIT_BACKEND=db: العدادات الحرجة (limitKeyedShared) عبر خلية ذرية
 *   مشتركة في القاعدة — تتفق مثيلات المضيف الواحد على العد نفسه.
 * - عدّ فشلات الدخول لكل معرف أساسه قاعدة LoginAttempt دائمة أصلاً (durable).
 * - لا معرف نصي ولا مفتاح خام في مفاتيح العدّاد أو السجلات — بصمات HMAC حصراً.
 */

interface Window {
  times: number[];
}
const windows = new Map<string, Window>();
let lastSweep = Date.now();

function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, w] of windows) {
    const kept = w.times.filter((t) => now - t < 3_600_000);
    if (kept.length === 0) windows.delete(k);
    else windows.set(k, { times: kept });
  }
}

export interface RateVerdict {
  allowed: boolean;
  retryAfterSec?: number;
}

/** فحص بلا تسجيل — هل المفتاح تجاوز السقف؟ (لا يضيف محاولة للحافظة) */
export function peekKeyed(key: string, max: number, windowMs: number): RateVerdict {
  const now = Date.now();
  sweep(now);
  const w = windows.get(key);
  if (!w) return { allowed: true };
  const kept = w.times.filter((t) => now - t < windowMs);
  if (kept.length >= max) {
    return { allowed: false, retryAfterSec: Math.ceil((windowMs - (now - kept[0])) / 1000) };
  }
  return { allowed: true };
}

/** نافذة منزلقة عامة بمفتاح حر — كل نوع طلب يحدد سقفه ونافذته */
export function limitKeyed(key: string, max: number, windowMs: number): RateVerdict {
  const now = Date.now();
  sweep(now);
  const w = windows.get(key) ?? { times: [] };
  w.times = w.times.filter((t) => now - t < windowMs);
  if (w.times.length >= max) {
    return { allowed: false, retryAfterSec: Math.ceil((windowMs - (now - w.times[0])) / 1000) };
  }
  w.times.push(now);
  windows.set(key, w);
  return { allowed: true };
}

// ═══ v3.3.7 — خلية معدل مشتركة ذرية عبر القاعدة (RATE_LIMIT_BACKEND=db) ═══
// نموذج RateLimitBucket: الرفع upsert واحد بـ INSERT ON CONFLICT — يُزيح النافذة
// المنتهية ويصعد العداد في جملة SQL واحدة ذرية، فتتفق مثيلات متعددة على ملف
// قاعدة واحد. القراءة بعده مباشرة؛ أي سباق قراءة ضئيل يميل نحو الصرامة (آمن أمنياً).
// المفتاح بصمة مضغوطة حصراً — لا معرف نصي ولا مفتاح API خام في القاعدة.
// ملاحظة صدق تشغيلية: هذا ينسق مثيلات على مضيف واحد (ملف SQLite مشترك)؛ النشر
// عبر مضيفين متعددين يحتاج Redis/Postgres — موثق في docs/AUTH-SETUP.md ولم
// يُنفذ هنا لعدم توفر خدمة Redis في بيئة التشغيل.

// ═══ v3.4.5 — وضع النشر معلن ومتحقق منه، لا افتراض صامت ═══
// - RATE_LIMIT_BACKEND=db        → خلفية مشتركة ذرية عبر القاعدة (مطلوبة متعدد العمليات).
// - RATE_LIMIT_SINGLE_PROCESS=1 → إعلان صريح أن النشر بعملية واحدة (الذاكرة عدّاد صحيح).
// - لا شيء منهما في الإنتاج     → إعداد غير مكتمل: المسارات المتميزة تفشل مغلقة (503)
//   بدل الانزلاق الصامت لعدّاد لكل عملية يُتجاوز بالتوازي. تكشفه رسالة إقلاع صادقة.
export type LimitDeployMode = "shared-db" | "single-process" | "unconfigured";

export function limitDeployMode(): LimitDeployMode {
  if (process.env.RATE_LIMIT_BACKEND === "db") return "shared-db";
  if (process.env.RATE_LIMIT_SINGLE_PROCESS === "1") return "single-process";
  return "unconfigured";
}

const SHARED_ENABLED = limitDeployMode() === "shared-db";
const IS_PRODUCTION = process.env.NODE_ENV === "production";
// v3.4.0 — التعطل لم يعد قفلاً دائماً: بعد فترة تهدئة تُعاد محاولة الخلفية
// المشتركة تلقائياً، فلا يبقى النشر محجوماً بالذاكرة بعد عولج القاعدة.
let sharedBroken = false;
let sharedRetryAt = 0;
const SHARED_RETRY_COOLDOWN_MS = 30_000;

/** هل الخلفية المشتركة قابلة للمحاولة الآن؟ */
function sharedAvailable(): boolean {
  if (!SHARED_ENABLED) return false;
  if (!sharedBroken) return true;
  if (Date.now() >= sharedRetryAt) {
    sharedBroken = false; // انتهت التهدئة — أعِد المحاولة
    return true;
  }
  return false;
}

function markSharedBroken(): void {
  sharedBroken = true;
  sharedRetryAt = Date.now() + SHARED_RETRY_COOLDOWN_MS;
}

async function dbTick(key: string, max: number, windowMs: number): Promise<RateVerdict> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - windowMs);
  await db.$executeRaw`
    INSERT INTO "RateLimitBucket" ("key", "count", "windowStart", "updatedAt")
    VALUES (${key}, 1, ${now}, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."windowStart" <= ${cutoff} THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimitBucket"."windowStart" <= ${cutoff} THEN ${now} ELSE "RateLimitBucket"."windowStart" END,
      "updatedAt" = ${now}`;
  const row = await db.rateLimitBucket.findUnique({ where: { key }, select: { count: true, windowStart: true } });
  if (!row) return { allowed: true };
  if (row.count > max) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((row.windowStart.getTime() + windowMs - now.getTime()) / 1000)),
    };
  }
  return { allowed: true };
}

/** خلية مشتركة: عدّ محاولة (فشل) — للمسارات العامة: تعطل الخلفية المشتركة
 *  يخفّض للذاكرة بشكل موثق (مُسجَّل) بدل تعطيل الحماية، مع إعادة محاولة دورية. */
export async function limitKeyedShared(key: string, max: number, windowMs: number): Promise<RateVerdict> {
  if (sharedAvailable()) {
    try {
      return await dbTick(key, max, windowMs);
    } catch {
      markSharedBroken();
      console.error("[rate-limit] shared backend unavailable — public endpoints degrade to in-memory (retry in 30s)");
    }
  }
  return limitKeyed(key, max, windowMs);
}

/** خلية مشتركة: فحص بلا تسجيل — هل تجاوز السقف؟
 *  الدلالة مطابقة لذاكرة peekKeyed حصراً: محجوب عند count >= max (v3.3.9 —
 *  كان > max فيمنح محاولة إضافية واحدة عن المسار الداخلي فيختلف سلوك
 *  الخلفيتين لنفس السقف). السقف يعني «max فشلاً مسجلاً ثم حجب». */
export async function peekKeyedShared(key: string, max: number, windowMs: number): Promise<RateVerdict> {
  if (sharedAvailable()) {
    try {
      const row = await db.rateLimitBucket.findUnique({ where: { key }, select: { count: true, windowStart: true } });
      if (!row || row.windowStart.getTime() + windowMs <= Date.now()) return { allowed: true };
      if (row.count >= max) {
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((row.windowStart.getTime() + windowMs - Date.now()) / 1000)) };
      }
      return { allowed: true };
    } catch {
      markSharedBroken();
      return peekKeyed(key, max, windowMs);
    }
  }
  return peekKeyed(key, max, windowMs);
}

// ═══ v3.4.0 — نسخة صارمة (fail-closed) للمسارات المتميزة ═══
// مصادقة المالك ومفاتيح الخوادم لا يجوز أن تتحول صامتاً لعدّاد لكل عملية
// (يُتجاوز عبر النسخ المتعددة) عند تعطل الخلفية المشتركة المعلنة — بل تُحجب
// حجباً آمناً برسالة واضحة وRetry-After حتى تعود الخلفية بعد التهدئة.
// النشرات بلا خلفية مشتركة (RATE_LIMIT_BACKEND غير db) تبقى على الذاكرة كما صُممت.

export interface StrictRateVerdict extends RateVerdict {
  /** true = الخلفية المشتركة المعلنة غير متاحة والإعداد المتميز فشل مغلقاً */
  unavailable?: boolean;
  /** سبب الفشل المغلق: تعطل خلفية معلنة، أو إعداد نشر غير مكتمل (v3.4.5) */
  reason?: "backend-down" | "config";
}

const UNAVAILABLE_VERDICT: StrictRateVerdict = {
  allowed: false,
  retryAfterSec: Math.ceil(SHARED_RETRY_COOLDOWN_MS / 1000),
  unavailable: true,
  reason: "backend-down",
};

const CONFIG_UNAVAILABLE_VERDICT: StrictRateVerdict = {
  allowed: false,
  retryAfterSec: Math.ceil(SHARED_RETRY_COOLDOWN_MS / 1000),
  unavailable: true,
  reason: "config",
};

/**
 * قرار الفرع بلا خلفية مشتركة مفعلة (v3.4.5):
 * - إعلان بعملية واحدة (RATE_LIMIT_SINGLE_PROCESS=1) → الذاكرة عدّاد صحيح فعلًا.
 * - تطوير/اختبار بلا إعلان → الذاكرة (سهولة تطوير موثقة، لا ادعاء حماية مشتركة).
 * - إنتاج بلا أي إعلان → فشل مغلق: لا صمت أمني، والمسار يرجع 503 حتى يُصحح الإعداد.
 */
function strictNoSharedVerdict(key: string, max: number, windowMs: number): StrictRateVerdict {
  const mode = limitDeployMode();
  if (mode === "single-process" || !IS_PRODUCTION) return limitKeyed(key, max, windowMs);
  return CONFIG_UNAVAILABLE_VERDICT;
}

function strictNoSharedPeek(key: string, max: number, windowMs: number): StrictRateVerdict {
  const mode = limitDeployMode();
  if (mode === "single-process" || !IS_PRODUCTION) return peekKeyed(key, max, windowMs);
  return CONFIG_UNAVAILABLE_VERDICT;
}

/** خلية مشتركة صارمة: عدّ — fail-closed عند تعطل الخلفية المشتركة المعلنة */
export async function limitKeyedSharedStrict(key: string, max: number, windowMs: number): Promise<StrictRateVerdict> {
  if (sharedAvailable()) {
    try {
      return await dbTick(key, max, windowMs);
    } catch {
      markSharedBroken();
      console.error("[rate-limit] shared backend unavailable — privileged endpoints fail CLOSED (retry in 30s)");
      return UNAVAILABLE_VERDICT;
    }
  }
  if (SHARED_ENABLED) return UNAVAILABLE_VERDICT;
  return strictNoSharedVerdict(key, max, windowMs);
}

/** خلية مشتركة صارمة: فحص بلا تسجيل — fail-closed عند تعطل الخلفية المشتركة المعلنة */
export async function peekKeyedSharedStrict(key: string, max: number, windowMs: number): Promise<StrictRateVerdict> {
  if (sharedAvailable()) {
    try {
      const row = await db.rateLimitBucket.findUnique({ where: { key }, select: { count: true, windowStart: true } });
      if (!row || row.windowStart.getTime() + windowMs <= Date.now()) return { allowed: true };
      if (row.count >= max) {
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((row.windowStart.getTime() + windowMs - Date.now()) / 1000)) };
      }
      return { allowed: true };
    } catch {
      markSharedBroken();
      console.error("[rate-limit] shared backend unavailable — privileged endpoints fail CLOSED (retry in 30s)");
      return UNAVAILABLE_VERDICT;
    }
  }
  if (SHARED_ENABLED) return UNAVAILABLE_VERDICT;
  return strictNoSharedPeek(key, max, windowMs);
}

// ===== أسرار بصمات المعرفات — لا معرف نصاً في قاعدة المحاولات =====

let identSecret: Buffer | null = null;
async function identifierSecret(): Promise<Buffer> {
  if (identSecret) return identSecret;
  const fromEnv = process.env.IDENTIFIER_HASH_SECRET;
  if (fromEnv && fromEnv.length >= 32) {
    identSecret = Buffer.from(fromEnv, "utf8");
    return identSecret;
  }
  const row = await db.serverSecret.findUnique({ where: { key: "identifier-hash-secret" } });
  if (row) {
    identSecret = Buffer.from(row.value, "hex");
    return identSecret;
  }
  const value = randomBytes(32).toString("hex");
  await db.serverSecret.upsert({ where: { key: "identifier-hash-secret" }, update: {}, create: { key: "identifier-hash-secret", value } });
  identSecret = Buffer.from(value, "hex");
  return identSecret;
}

export async function identifierHash(identifier: string): Promise<string> {
  const secret = await identifierSecret();
  return createHmac("sha256", secret).update(`ident:${identifier.toLowerCase().trim()}`).digest("hex");
}

// ===== سجل المحاولات مع تنظيف استبقاء كسول =====

const LOGIN_ATTEMPT_RETENTION_DAYS = Number(process.env.RETENTION_LOGIN_ATTEMPT_DAYS ?? "90");
const AUDIT_RETENTION_DAYS = Number(process.env.RETENTION_AUDIT_DAYS ?? "365");
let opCount = 0;

async function retentionSweep(): Promise<void> {
  // كل ~25 عملية كتابة: حذف ما تجاوز مدة الاستبقاء الموثقة
  try {
    const cutoffLogin = new Date(Date.now() - LOGIN_ATTEMPT_RETENTION_DAYS * 86_400_000);
    const cutoffAudit = new Date(Date.now() - AUDIT_RETENTION_DAYS * 86_400_000);
    await db.loginAttempt.deleteMany({ where: { createdAt: { lt: cutoffLogin } } });
    await db.auditLog.deleteMany({ where: { action: "auth-event", createdAt: { lt: cutoffAudit } } });
  } catch {
    /* التنظيف تحسيني — تعثره لا يعطل المسار الأساسي */
  }
}

/**
 * تسجيل محاولة مصادقة — المعرف ببصمة HMAC فقط، وIP ببصمة + نسخة مشفرة.
 * أساس التحقيق في الأنماط المتكررة دون تخزين أي معرف نصي.
 */
export async function recordAuthAttempt(params: {
  req: NextRequest | Request;
  kind: "login" | "register" | "reset" | "phone-verify" | "google" | "owner";
  identifier: string;
  success: boolean;
  failReason?: string;
  /** v3.4.4 — ربط مباشر بالمستخدم متى عرفه المُستدعي؛ null = ربط قديم غير مؤكد */
  userId?: string | null;
}): Promise<void> {
  try {
    const ip = clientIpFrom(params.req);
    const [h, enc] = await Promise.all([ipHash(ip), encryptIp(ip)]);
    await db.loginAttempt.create({
      data: {
        kind: params.kind,
        identifierHash: await identifierHash(params.identifier || "empty"),
        success: params.success,
        failReason: params.failReason ?? null,
        userId: params.userId ?? null,
        ipMask: validIpOrNull(ip) ? maskIp(ip) : null,
        ipHash: h,
        ipEnc: enc,
      },
    });
    if (++opCount % 25 === 0) await retentionSweep();
  } catch {
    /* تسجيل المحاولة تحسيني أمنياً — تعثره لا يمنع المستخدم */
  }
}

/**
 * عدّاد محاولات فاشلة متتالية لمعرف ما — أساس الحجب التدريجي.
 * النجاح يصفّر العداد. الحدود: 5 فشلات / 15 دقيقة لكل معرف.
 */
export function loginFailuresVerdict(identHash: string): RateVerdict {
  return limitKeyed(`login-fail:${identHash}`, 5, 15 * 60_000);
}

export function noteLoginFailure(identHash: string): void {
  limitKeyed(`login-fail:${identHash}`, 5, 15 * 60_000);
}
