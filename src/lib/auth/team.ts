import { createHash, randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ownerFromRequest, type OwnerPrincipal, ownerAudit } from "./owner-auth";
import { writeAudit } from "./audit";
import type { StrictRateVerdict } from "./rate-limit";

/**
 * إدارة الفريق والصلاحيات — v3.4.1
 *
 * نموذج الصلاحيات (فصل صارم):
 * - المالك عبر جلسة OwnerSession صالحة هو الوحيد المخول إنشاء الدعوات وتغيير
 *   الأدوار الإشرافية وتعليق/استئناف الوصول الإداري وإبطال جلسات الأعضاء.
 *   الحارس هنا ownerFromRequest حصراً — جلسة إشرافية (admin/moderator) تُرفض
 *   401 حتى لو كانت مؤهلة كلياً: لا إدارة ذاتية للصلاحيات ولا تسلسل منح.
 * - admin/moderator يمارسان صلاحياتهما القائمة في مساراتها الحالية فقط.
 * - صلاحيات الجهة الأمنية (authority) خارج هذه الوحدة كلياً — لا توسّع.
 *
 * أمان الدعوات (مجددة في v3.4.5):
 * - الرمز 256 بت base64url — يُخزَّن sha256 حصراً، والخام يُعرض للمالك مرة
 *   واحدة ولا يدخل أي سجل. الدعوة وحيدة الاستخدام ومقيّدة بالدور وبحساب
 *   مستهدف موجود (targetUserId — المعرف الداخلي الثابت حصراً: اسم مستخدم
 *   وحده ليس إثبات هوية) وبصلاحية زمنية.
 * - القبول يتطلب جلسة المستخدم المطابق للمعرف الداخلي المستهدف (الاسم شرط
 *   إضافي محكم) — فحتى تسريب الرابط لا يمنح شيئاً لغير صاحب الهوية، والمعاملة
 *   الذرية تحسم التسابق (قبولان/إلغاء متزامنان، أو تغيّر حالة الحساب داخل
 *   المعاملة نفسها).
 * - الرمز لا يتسرب: الصفحة تمسحه من شريط العنوان فور الالتقاط (replaceState)،
 *   والمعاينة بترويسة حصراً، والصفحة وواجهات الدعوات بلا Referrer ولا تخزين.
 * - منح دور إشرافي يُبطل جلسات العضو فوراً — العودة عبر الدخول تُلزمه
 *   بتهيئة/تحقق TOTP الإلزامي (بوابة supervisorFrom القائمة)، فلا وصول
 *   إشرافياً بلا عامل ثانٍ مُثبت خادمياً على الجلسة نفسها.
 *
 * التدقيق: كل إجراء يُوثَّق في AuditLog (action: team-*) وفي OwnerAuditLog —
 * بلا كلمات مرور ولا رموز دعوات خام ولا مفاتيح جلسات ولا بيانات ضحايا.
 */

export const TEAM_ROLES = ["admin", "moderator"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];
export const ALL_ROLES = ["user", ...TEAM_ROLES] as const;

/** صلاحية الدعوة الافتراضية 72 ساعة — السقف 7 أيام والحد الأدنى ساعة */
export const INVITE_TTL_DEFAULT_HOURS = 72;
export const INVITE_TTL_MAX_HOURS = 24 * 7;
export const INVITE_TTL_MIN_HOURS = 1;

/** سقوف الحد من المعدل لكل مسار (نافذة بساعات/دقائق بحسب الحساسية) */
export const TEAM_RATE_LIMITS = {
  invite: { max: 12, windowMs: 3_600_000 }, // دعوات/ساعة
  cancel: { max: 30, windowMs: 3_600_000 },
  role: { max: 30, windowMs: 3_600_000 },
  suspend: { max: 30, windowMs: 3_600_000 },
  sessionsRevoke: { max: 30, windowMs: 3_600_000 },
  membersRead: { max: 120, windowMs: 60_000 },
  auditRead: { max: 60, windowMs: 60_000 },
  invitePreview: { max: 30, windowMs: 60_000 },
  inviteAccept: { max: 15, windowMs: 3_600_000 },
  inviteAcceptToken: { max: 8, windowMs: 3_600_000 },
} as const;

export interface TeamGuardResult {
  owner: OwnerPrincipal;
}

/** حارس جلسة المالك حصراً — جلسة إشرافية أو غائبة تُرفض دون أي تلميح */
export async function ownerOnly(req: NextRequest): Promise<OwnerPrincipal | null> {
  return ownerFromRequest(req);
}

/**
 * v3.4.5 — رد حجب موحد لعدادات الفريق المشتركة الصارمة:
 * - 429 مع Retry-After: تجاوز سقف حقيقي على الخلية المشتركة.
 * - 503 مع Retry-After: الخلفية المشتركة المعلنة تعطلت (أو إعداد النشر ناقص)
 *   — الحماية فشلت مغلقاً ولا تنزل لذاكرة كل عملية بصمت.
 * يعيد null عند السماح. الرسائل تشخيص عام بلا تفاصيل داخلية.
 */
export function teamRateBlock(message: string, ...verdicts: StrictRateVerdict[]): NextResponse | null {
  const unavail = verdicts.find((v) => v.unavailable);
  if (unavail) {
    return NextResponse.json(
      { error: "خدمة العدّ المشترك غير متاحة مؤقتاً — الحماية مغلقة آمناً، أعد المحاولة بعد قليل" },
      { status: 503, headers: { "Retry-After": String(unavail.retryAfterSec ?? 30) } }
    );
  }
  const exceeded = verdicts.find((v) => !v.allowed);
  if (exceeded) {
    return NextResponse.json(
      { error: message },
      { status: 429, headers: { "Retry-After": String(exceeded.retryAfterSec ?? 60) } }
    );
  }
  return null;
}

/** بصمة رمز الدعوة — sha256 كافٍ لرمز 256 بت؛ الغرض تخزين لا تحقق إضافي */
export function hashInviteToken(raw: string): string {
  return createHash("sha256").update(`deraak-invite:${raw}`).digest("hex");
}

/** رمز دعوة جديد — 256 بت base64url */
export function generateInviteToken(): string {
  return randomBytes(32).toString("base64url");
}

/** رابط الدعوة — من الأصل المعلن للنشر إن عُرّف وإلا من ترويسة Host الفعلية
 *  (req.url يطبّعه Next أصلياً وقد لا يعكس المضيف الواصل — Host أصدق هنا).
 *  x-forwarded-proto يُقرأ للعرض فقط: الرابط ينسخه المالك، والأمان يرتبط
 *  بالرمز نفسه لا بالنص المعروض. الرمز في الاستعلام مقصود لسهولة المشاركة —
 *  صفحة الاستقبال تمسحه من العنوان فور الالتقاط (v3.4.5) والصفحة بلا Referrer. */
export function inviteUrlFor(req: NextRequest, token: string): string {
  const configured = process.env.APP_PUBLIC_ORIGIN?.trim().replace(/\/+$/, "");
  if (configured && /^https?:\/\//.test(configured)) {
    return `${configured}/team-invite?token=${encodeURIComponent(token)}`;
  }
  const host = req.headers.get("host")?.trim();
  const local = host?.startsWith("localhost") || host?.startsWith("127.0.0.1");
  const proto = local ? "http" : (req.headers.get("x-forwarded-proto") ?? "https");
  const origin = host ? `${proto}://${host}` : new URL(req.url).origin;
  return `${origin}/team-invite?token=${encodeURIComponent(token)}`;
}

/** إنقضاء الدعوة بالخمول — تُعلَّم expired عند أول لمسة لها بعد expiresAt */
export async function lazyExpireInvite(invite: { id: string; status: string; expiresAt: Date }): Promise<boolean> {
  if (invite.status === "pending" && invite.expiresAt.getTime() <= Date.now()) {
    await db.teamInvite
      .updateMany({ where: { id: invite.id, status: "pending" }, data: { status: "expired", resolvedAt: new Date() } })
      .catch(() => undefined);
    return true;
  }
  return false;
}

/** توثيق مزدوج: AuditLog العام (سجل تغييرات الفريق) + OwnerAuditLog (سجل المالك) */
export async function teamAudit(input: {
  req?: NextRequest;
  action: string;
  ok?: boolean;
  targetType?: string;
  targetId?: string;
  meta?: Record<string, unknown>;
}): Promise<void> {
  await writeAudit({
    req: input.req,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    meta: { via: "owner-session", outcome: input.ok === false ? "rejected" : "applied", ...(input.meta ?? {}) },
  });
  await ownerAudit({ req: input.req, action: input.action, ok: input.ok ?? true, meta: input.meta ?? {} });
}

/** مطابقة هوية الدعوة — غير حساسة لحالة الأحرف، تفادي الأدوار البديلة */
export function inviteIdentityMatches(targetUsername: string, username: string | null): boolean {
  if (!username) return false;
  return targetUsername.trim().toLowerCase() === username.trim().toLowerCase();
}

/** آخر نشاط فعلي للعضو — آخر جلسة له بلا إبطال (لعرضه في الجدول) */
export function lastActivityFromSessions(sessions: { lastSeenAt: Date }[]): string | null {
  if (sessions.length === 0) return null;
  return sessions[0].lastSeenAt.toISOString();
}
