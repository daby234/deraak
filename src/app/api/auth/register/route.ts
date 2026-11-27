import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { hashPassword, checkPasswordPolicy } from "@/lib/auth/password";
import { checkUsername, normalizeContact, publicUser } from "@/lib/auth/identity";
import { createSessionForUser, setSessionCookie, sameOriginOk, csrfFail } from "@/lib/auth/session";
import { limitKeyedSharedStrict, recordAuthAttempt } from "@/lib/auth/rate-limit";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { ipBanGuard } from "@/lib/auth/ipban";

export const runtime = "nodejs";

/**
 * إنشاء حساب جديد — معرف دخول + كلمة مرور Argon2id (+ تواصل اختياري للاستعادة).
 * ضد التعداد: خطأ المعرف المحجوز/المكرر رسالة واحدة عامة مع exists:true
 * (لإرشاد المستخدم نفسه فقط دون تأكيد وجود حسابات الآخرين لأي طرف ثالث).
 * الجلسة تُسلَّم في كوكي HttpOnly — لا رموز في localStorage إطلاقاً.
 */

const bodySchema = z.object({
  name: z.string().trim().min(2, "الاسم بين حرفين و60 حرفاً").max(60),
  username: z.string().trim().min(3, "المعرف 3-32 محرفاً").max(32),
  password: z.string().min(10, "كلمة المرور 10 محارف على الأقل").max(128),
  contact: z.string().trim().max(120).optional().or(z.literal("")),
  avatar: z.string().max(300_000).nullable().optional(),
});

export async function POST(req: NextRequest) {
  if (!sameOriginOk(req)) return csrfFail();

  // حظر IP إشرافي — يرد العنوان المحظور عند الباب قبل أي معالجة
  const banReject = await ipBanGuard(req);
  if (banReject) return banReject;

  // حد التسجيل: 5 حسابات/ساعة لكل عنوان اتصال — v3.4.6: خلية مشتركة ذرية
  // عبر القاعدة (صارمة): تتفق العمليات على العد نفسه، وتعطل الخلفية يرفض
  // آمناً 503 — لا عدّاد لكل عملية يُتجاوز بالتوازي ولا سقف مفتوح عند العطل.
  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  const regLimit = await limitKeyedSharedStrict(`register:${ipH ?? "unknown"}`, 5, 3_600_000);
  if (regLimit.unavailable) {
    return NextResponse.json(
      { error: "خدمة العدّ المشترك غير متاحة مؤقتاً — أعد المحاولة بعد قليل (رفض آمن)" },
      { status: 503, headers: { "Retry-After": String(regLimit.retryAfterSec ?? 30) } }
    );
  }
  if (!regLimit.allowed) {
    return NextResponse.json(
      { error: `محاولات تسجيل كثيرة — انتظر ${Math.ceil((regLimit.retryAfterSec ?? 3600) / 60)} دقيقة` },
      { status: 429, headers: { "Retry-After": String(regLimit.retryAfterSec ?? 3600) } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 });
  }
  const { name, password } = parsed.data;
  const uname = checkUsername(parsed.data.username);
  if (!uname.ok) {
    await recordAuthAttempt({ req, kind: "register", identifier: parsed.data.username, success: false, failReason: "bad-username" });
    return NextResponse.json({ error: uname.error }, { status: 400 });
  }
  const policy = checkPasswordPolicy(password, uname.normalized);
  if (!policy.ok) {
    return NextResponse.json({ error: policy.error }, { status: 400 });
  }

  // التواصل اختياري — إن وُجد يُطبَّع ويُستخدم للاستعادة لاحقاً
  let contact: string | null = null;
  let contactType = "none";
  if (parsed.data.contact) {
    const c = normalizeContact(parsed.data.contact);
    if (!c.ok) return NextResponse.json({ error: c.error }, { status: 400 });
    const taken = await db.user.findUnique({ where: { contact: c.contact }, select: { id: true } });
    if (taken) {
      return NextResponse.json({ error: "هذا التواصل مرتبط بحساب آخر — استخدم بريداً أو رقماً آخر أو اتركه فارغاً" }, { status: 409 });
    }
    contact = c.contact;
    contactType = c.contactType;
  }

  const exists = await db.user.findUnique({ where: { username: uname.normalized! }, select: { id: true } });
  if (exists) {
    await recordAuthAttempt({ req, kind: "register", identifier: uname.normalized!, success: false, failReason: "username-taken" });
    return NextResponse.json({ error: "هذا المعرف مسجل مسبقاً — جرّب تسجيل الدخول أو اختر غيره", exists: true }, { status: 409 });
  }

  try {
    const passwordHash = await hashPassword(password);
    const user = await db.user.create({
      data: {
        name,
        username: uname.normalized!,
        passwordHash,
        contact,
        contactType,
        avatar: typeof parsed.data.avatar === "string" && parsed.data.avatar.startsWith("data:image/") ? parsed.data.avatar : null,
      },
    });
    const ipHashValue = await ipHash(ip);
    const token = await createSessionForUser(user.id, ipHashValue, req.headers.get("user-agent"));
    await recordAuthAttempt({ req, kind: "register", identifier: uname.normalized!, success: true, userId: user.id });
    return setSessionCookie(NextResponse.json({ user: publicUser(user) }, { status: 201 }), token);
  } catch (err) {
    // v3.4.0 — تمييز صادق: تعارض قيد التفرد (سباق نادر) يختلف عن فشل القاعدة.
    // تصنيف كل خطأ قاعدة «المعرف مسجل» كان يضلل المستخدم ويخفي الأعطال الفعلية.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      await recordAuthAttempt({ req, kind: "register", identifier: uname.normalized!, success: false, failReason: "race" });
      return NextResponse.json({ error: "هذا المعرف مسجل مسبقاً — اختر غيره", exists: true }, { status: 409 });
    }
    console.error("[register] db failure:", err instanceof Error ? err.message : err);
    await recordAuthAttempt({ req, kind: "register", identifier: uname.normalized!, success: false, failReason: "db-error" });
    return NextResponse.json(
      { error: "تعذر إنشاء الحساب الآن — خدمة التسجيل مشغولة، أعد المحاولة بعد قليل" },
      { status: 503 }
    );
  }
}
