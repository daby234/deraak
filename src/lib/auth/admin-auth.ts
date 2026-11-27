import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual, createHash } from "node:crypto";
import type { User } from "@prisma/client";
import { currentUser, sameOriginOk, type CurrentSession } from "@/lib/auth/session";
import { ownerFromRequest } from "@/lib/auth/owner-auth";
import { limitKeyedSharedStrict, peekKeyedSharedStrict } from "@/lib/auth/rate-limit";
import { clientIpFrom } from "@/lib/auth/ip";
import { writeAudit } from "@/lib/auth/audit";

/**
 * إذن خادمي fail-closed للوحات الإشراف وبوابة الجهة — v3.3.7 + v3.4.0.
 * v3.4.0: فحص Origin مركزي على مسار الكوكيز للطلبات المتغيّرة الحالة
 * (جلسات الإشراف والمالك — المتصفح يرسل Origin دائماً على POST/PATCH/DELETE)،
 * وعدادات المفاتيح صارمة fail-closed عند تعطل الخلفية المشتركة المعلنة —
 * لا تخفيض صامت لعدّاد لكل عملية قابل للتجاوز عبر النسخ.
 *
 * ترتيب التقييم (الجلسة أولاً — لا يحجبها عدّاد مفاتيح أبداً):
 * 1) جلسة إشرافية: دور صريح + 2FA مفعلة على الحساب + مؤشر mfaVerifiedAt خادمي
 *    على الجلسة نفسها (أُنشئت بعد نجاح عامل ثانٍ فعلي) + حالة نشطة. الجلسة
 *    الصادرة قبل التفعيل أو عبر Google دون تحقق توتب تُرفض مهما كان الدور.
 * 2) مفتاح الخادم الانتقالي (server-to-server): معطل افتراضياً — لا يعمل إلا
 *    بـ LEGACY_SERVER_KEYS=1 الصريح (الهجرة موثقة في docs/AUTH-SETUP.md).
 *    الترويسة فقط؛ أي ?key= في الرابط فشل مُحصى ومرفوض.
 *
 * عدّاد الفشل الطبقي (إصلاح ثغرة تجاوز IP المجهول):
 * - بصمة الاعتماد sha256(القيمة المقدمة) — فشل نفس المفتاح يُحصى من أي مصدر.
 * - لكل مصدر IP معروف — 8 فشلات/15 دقيقة.
 * - سقف إساءة عام للنشر — 100 فشل/15 دقيقة على مسار المفتاح كله.
 * - المصادر المجهولة IP (بلا وكيل موثوق) تُحصى في بصمة الاعتماد + السقف العام،
 *   فلا يوجد «unknown» يعفى من العد — ولا يُحجب بسببه مستخدم حقيقي لجلسة.
 * مفاتيح العدّاد بصمات حصراً — لا قيمة مفتاح خام في الذاكرة المشتركة أو السجلات.
 * كل استجابة حساسة no-store.
 */

export type SupervisorRole = "admin" | "moderator" | "authority";

/** v3.4.0 — هل الطلب متغيّر الحالة؟ GET/HEAD/OPTIONS مستثناة من فحص CSRF:
 *  طلب GET بنفس الأصل قد يصدر بلا ترويسة Origin قانونياً، وGET لا يغيّر حالة. */
function isStateChanging(req: NextRequest): boolean {
  const m = req.method.toUpperCase();
  return m !== "GET" && m !== "HEAD" && m !== "OPTIONS";
}

/** سقف طبقة بصمة الاعتماد/المصدر — نفس 8/15 دقيقة المثبتة في اختبارات الأمان */
const KEY_FAIL_MAX = 8;
const KEY_FAIL_WINDOW = 15 * 60_000;
/** السقف العام للنشر على مسار المفتاح — عدّاد إساءة واسع لا يمس جلسات المستخدمين */
const KEY_FAIL_GLOBAL_MAX = 100;

/** مقارنة زمن-ثابتة لسلسلتين — تساوي الطول شرط ضمني بالمقارنة الآمنة */
function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length || ba.length === 0) return false;
  return timingSafeEqual(ba, bb);
}

/** بصمة الاعتماد المقدم — sha256 كافٍ هنا لأن المفتاح عالي الإنتروبيا والغرض
 *  عدّ لا تحقق؛ لا قيمة خام تُخزن في أي مفتاح عدّاد */
function credentialFingerprint(provided: string): string {
  return createHash("sha256").update(`keycred:${provided}`).digest("hex").slice(0, 32);
}

/**
 * المستخدم الإشرافي من الجلسة — يتطلب كُل: دور صريح من القائمة + 2FA مفعلة على
 * الحساب + مؤشر mfaVerifiedAt خادمي على الجلسة الحالية + حالة نشطة.
 * الجلسة الصادرة بتحقق كلمة مرور فقط (قبل التفعيل أو بعد إيقافه) أو جلسة Google
 * بلا تحقق عامل ثانٍ لا تصلح للإشراف — النافذة القديمة مغلقة تماماً.
 */
export async function supervisorFrom(
  req: NextRequest,
  roles: readonly SupervisorRole[] = ["admin", "moderator"]
): Promise<CurrentSession | null> {
  const cur = await currentUser(req);
  if (!cur) return null;
  const u = cur.user;
  if (u.status !== "active") return null;
  if (!roles.includes(u.role as SupervisorRole)) return null;
  if (!u.totpEnabledAt) return null; // لا إشراف بلا عامل ثانٍ مفعل — fail-closed
  if (!cur.mfaVerifiedAt) return null; // لا إشراف بجلسة لم تُنجز تحققاً فعلياً خادمياً
  return cur;
}

/** الاعتماد المفتاحي المقدم في الطلب — ترويسة أو ?key= الممنوع (كلاهما يُحصى) */
function presentedKeyCredential(req: NextRequest, header: string): string | null {
  const urlKey = new URL(req.url).searchParams.get("key");
  if (urlKey) return urlKey;
  const headerKey = (req.headers.get(header) ?? "").trim();
  return headerKey.length > 0 ? headerKey : null;
}

/** تسجيل فشل مفتاح — الطبقات الثلاث معاً (صارمة fail-closed)؛ يعمل حتى مع IP مجهول */
async function recordKeyFail(provided: string, ip: string): Promise<void> {
  await limitKeyedSharedStrict(`admin-key-fail:k:${credentialFingerprint(provided)}`, KEY_FAIL_MAX, KEY_FAIL_WINDOW);
  await limitKeyedSharedStrict(`admin-key-fail:global`, KEY_FAIL_GLOBAL_MAX, KEY_FAIL_WINDOW);
  if (ip && ip !== "unknown") {
    await limitKeyedSharedStrict(`admin-key-fail:ip:${ip}`, KEY_FAIL_MAX, KEY_FAIL_WINDOW);
  }
}

/** هل مسار المفتاح محجوب لهذا الطلب؟ — فحص بلا تسجيل (التسجيل عند الفشل حصراً).
 *  v3.4.0 — fail-closed: تعطل الخلفية المشتركة المعلنة يحجب المسار بدل تخفيض
 *  صامت لعدّاد لكل عملية قابل للتجاوز عبر النسخ المتعددة. */
async function adminKeyBlocked(req: NextRequest, presented: string): Promise<boolean> {
  const ip = clientIpFrom(req);
  const cred = await peekKeyedSharedStrict(`admin-key-fail:k:${credentialFingerprint(presented)}`, KEY_FAIL_MAX, KEY_FAIL_WINDOW);
  const global = await peekKeyedSharedStrict(`admin-key-fail:global`, KEY_FAIL_GLOBAL_MAX, KEY_FAIL_WINDOW);
  if (cred.unavailable || global.unavailable) return true;
  if (!cred.allowed || !global.allowed) return true;
  // IP معروف: سقفه الخاص. IP مجهول: لا بصمة مصدر — يكفي بصمة الاعتماد + السقف العام
  if (ip && ip !== "unknown") {
    const ipV = await peekKeyedSharedStrict(`admin-key-fail:ip:${ip}`, KEY_FAIL_MAX, KEY_FAIL_WINDOW);
    return ipV.unavailable || !ipV.allowed;
  }
  return false;
}

/**
 * مسار المفتاح الانتقالي للخوادم (server-to-server) — v3.3.7:
 * - معطل كلياً افتراضياً: LEGACY_SERVER_KEYS غير مساوٍ "1" يعني لا مسار مفتاح
 *   إطلاقاً (fail-closed). أي تكامل قائم يجب أن يهاجر لجلسات خدمة مخصوصة أو
 *   يفعّل المسار صراحة مع أثر تدقيق كامل.
 * - ?key= في الرابط مرفوض صراحة ويُحصى فشلاً — لا أسرار في عناوين URL.
 * - المفتاح من البيئة حصراً وبطول ≥16 — غيابه/ضعفه = الفشل يُحصى والمسار مرفوض.
 * - النجاح يُسجل في سجل التدقيق (server-key-auth) — كل استخدام مفتاح مُوثق.
 */
export async function envKeyOk(
  req: NextRequest,
  envVar: string,
  header: string,
  presented?: string | null
): Promise<boolean> {
  const ip = clientIpFrom(req);
  const provided = presented ?? presentedKeyCredential(req, header) ?? "";

  // رفض صريح لأي مفتاح في الرابط — المسار ممنوع منذ v3.3.6 ويُحصى فشلاً دائماً
  if (new URL(req.url).searchParams.get("key")) {
    await recordKeyFail(provided || "url-key", ip);
    return false;
  }
  if (!provided) return false; // بلا اعتماد مقدم — رفض صامت بلا عدّ

  const legacyEnabled = process.env.LEGACY_SERVER_KEYS === "1";
  const expected = legacyEnabled ? process.env[envVar] ?? "" : "";
  if (!legacyEnabled || !expected || expected.length < 16) {
    // المسار معطل (افتراضي) أو السر غير مثبت/ضعيف — الفشل يُحصى (مجسّس على مسار معطل عدوّه)
    await recordKeyFail(provided, ip);
    return false;
  }
  if (!safeEqual(provided, expected)) {
    await recordKeyFail(provided, ip);
    return false;
  }
  await writeAudit({
    req,
    action: "server-key-auth",
    targetType: "panel",
    targetId: envVar,
    meta: { event: "legacy-server-key", note: "مسار مفتاح انتقالي — يُوصى بالهجرة لجلسات خدمة" },
  });
  return true;
}

/**
 * البوابة الموحدة — v3.3.7 الجلسة أولاً:
 * 1) جلسة إشرافية مؤهلة (دور + 2FA حساب + mfaVerifiedAt جلسة) → تعاد الجلسة.
 * 2) جلسة مالك صالحة → "owner" (v3.3.9). قناة ضمان المالك مستقلة ومكافئة:
 *    Argon2id + عدادات فشل مشتركة + جلسة خادمية قابلة للإبطال + تدقيق مخصص —
 *    موثقة في src/lib/auth/owner-auth.ts و docs/OWNER-ACCESS.md. لا تمنح
 *    صلاحيات الجهة (authority) — ذلك دور شراكة منفصل بأسمائه حصراً.
 * 3) لا جلسة: يُقيَّم مسار المفتاح فقط إن قُدّم اعتماد مفتاحي فعلاً — الطلب
 *    العادي بلا مصادقة يُرفض 401 صامتاً بلا أي عدّ.
 * 4) اعتماد مقدم ومحجوب بعدادات الفشل → "blocked" (429). مواطن جلسة صالحة
 *    تشارك الوكيل مع مهاجم لا يُلمس: عدّاد المفاتيح لا يقيّم الجلسات أصلاً.
 * تعيد الجلسة إن كان الإذن منها، أو "owner" لجلسة المالك، أو "env-key" عند
 * مفتاح الخادم (الفاعل يوثَّق server-key)، أو null للرفض، أو "blocked" للحجب.
 */
export type PanelAuth = CurrentSession | "owner" | "env-key" | "blocked";

/**
 * allowOwner (افتراضي true): بوابات الإشراف العادية تقبل جلسة المالك.
 * بوابات الجهة الأمنية (authority) تمرر allowOwner:false حصراً — صلاحيات
 * الجهة دور شراكة منفصل لا يمتد إليه المالك (فصل صلاحيات صريح).
 */
export async function authorizePanel(
  req: NextRequest,
  opts: { envVar: string; header: string; roles?: readonly SupervisorRole[]; allowOwner?: boolean }
): Promise<PanelAuth | null> {
  // v3.4.0 — حماية CSRF مركزية لمسار الكوكيز (جلسة إشرافية/مالك): كل طلب متغيّر
  // الحالة يُشترط فيه Origin سليم قبل النظر في الجلسة. مسار المفتاح الخادمي
  // (server-to-server بلا كوكي) غير قابل لهجوم CSRF أصلاً فلا يُشترط فيه Origin،
  // وفشل الفحص يُسقط مسار الكوكيز فقط (يُكمل تقييمه لمسار المفتاح).
  const cookiePathAllowed = !isStateChanging(req) || sameOriginOk(req);
  const sup = cookiePathAllowed ? await supervisorFrom(req, opts.roles) : null;
  if (sup) return sup;
  if (cookiePathAllowed && opts.allowOwner !== false) {
    const owner = await ownerFromRequest(req);
    if (owner) return "owner";
  }
  const presented = presentedKeyCredential(req, opts.header);
  if (!presented) return null;
  if (await adminKeyBlocked(req, presented)) return "blocked";
  if (await envKeyOk(req, opts.envVar, opts.header, presented)) return "env-key";
  return null;
}

/**
 * بوابة المسارات التي لا تعرف مفاتيح خوادم — جلسة إشرافية أو مالك حصراً.
 * v3.3.9: تعترف بجلسة المالك بعد الجلسات الإشرافية وبنفس شروطها الصارمة
 * (انظر توثيق القناة أعلاه). تعيد الجلسة، أو "owner"، أو null للرفض.
 */
export async function supervisorOrOwner(
  req: NextRequest,
  roles?: readonly SupervisorRole[]
): Promise<CurrentSession | "owner" | null> {
  // v3.4.0 — نفس بوابة CSRF المركزية: مسار الكوكيز على الطلبات المتغيّرة
  // للحالة يُشترط فيه Origin سليم (المتصفح يرسله دائماً على POST/PATCH/DELETE).
  if (!isStateChanging(req) || sameOriginOk(req)) {
    const sup = await supervisorFrom(req, roles);
    if (sup) return sup;
    const owner = await ownerFromRequest(req);
    if (owner) return "owner";
  }
  return null;
}

/**
 * فاعل التدقيق من نتيجة البوابة — جلسة إشرافية تعيد مستخدمها؛ المالك ومفتاح
 * الخادم يعيدان null (لا صف مستخدم مزوّر) وسياق الفاعل يُوثَّق في meta
 * (via: owner-session / server-key) وفي OwnerAuditLog للمسارات المخصصة.
 */
export function auditActor(auth: PanelAuth | null): User | null {
  return auth && typeof auth !== "string" ? auth.user : null;
}

/** رد 401 موحد — بلا أي تلميح لسبب الرفض، مع no-store */
export function denyPanel(message = "غير مصرح — الدخول بحساب إشرافي أو رمز الخادم مطلوب"): NextResponse {
  return noStore(NextResponse.json({ error: message }, { status: 401 }));
}

/** رد 429 لحجب تخمين المفاتيح — الفشل المتكرر يحجب مسار المفتاح مؤقتاً */
export function denyBlocked(): NextResponse {
  return noStore(
    NextResponse.json(
      { error: "محاولات وصول متكررة فاشلة — الخدمة محجوبة مؤقتاً (15 دقيقة)" },
      { status: 429, headers: { "Retry-After": "900" } }
    )
  );
}

/** فرض عدم التخزين المؤقت على استجابة حساسة (وكلاء + متصفح) */
export function noStore(res: NextResponse): NextResponse {
  res.headers.set("Cache-Control", "no-store, max-age=0, must-revalidate");
  res.headers.set("Pragma", "no-cache");
  res.headers.set("X-Content-Type-Options", "nosniff");
  return res;
}
