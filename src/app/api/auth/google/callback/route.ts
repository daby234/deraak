import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { googleConfigured, exchangeGoogleCode } from "@/lib/auth/google";
import { createSessionForUser } from "@/lib/auth/session";
import { publicUser } from "@/lib/auth/identity";
import { limitKeyed } from "@/lib/auth/rate-limit";
import { clientIpFrom, ipHash } from "@/lib/auth/ip";
import { writeAudit } from "@/lib/auth/audit";

export const runtime = "nodejs";

/**
 * كولباك Google — قلب الثقة:
 * - تحقق من state (خادمي)، استبدال الكود مع code_verifier (PKCE)،
 *   تحقق موقّع من ID Token مقابل JWKS بGoogle + فحص nonce — ثم فقط
 *   ننشئ/نربط الحساب. لا يُقبل أي بيانات قادمة من العميل كإثبات هوية.
 * - الربط: حساب موجود بنفس بريد Google المُوثق يُربط بالهوية؛ وإلا
 *   يُنشأ حساب جديد (username تلقائي google-<أول 8 من sub>).
 * - عند الخطأ: تحويل لشاشة الدخول مع كود خطأ عام (لا تفاصيل أمنية).
 */

function failRedirect(origin: string, code: string): NextResponse {
  return NextResponse.redirect(`${origin}/#auth?google=${encodeURIComponent(code)}`);
}

export async function GET(req: NextRequest) {
  const origin = `${req.nextUrl.protocol}//${req.headers.get("host") ?? req.nextUrl.host}`;
  const cfg = googleConfigured(origin);
  if (!cfg) return failRedirect(origin, "not-configured");

  const code = req.nextUrl.searchParams.get("code") ?? "";
  const state = req.nextUrl.searchParams.get("state") ?? "";
  const err = req.nextUrl.searchParams.get("error");
  if (err || !code || !state) return failRedirect(origin, err ? "user-cancel" : "invalid-flow");

  const ip = clientIpFrom(req);
  const ipH = await ipHash(ip);
  const limit = limitKeyed(`google-cb:${ipH ?? "unknown"}`, 10, 3_600_000);
  if (!limit.allowed) return failRedirect(origin, "rate-limited");

  const result = await exchangeGoogleCode(cfg, code, state);
  if (!result.ok) {
    await writeAudit({ req, action: "auth-event", targetType: "session", meta: { event: "google-callback-failed", reason: result.reason } });
    return failRedirect(origin, result.reason);
  }

  const profile = result.profile;
  // ربط عبر بريد موثق فقط — البريد غير الموثق لا يملك حساباً بذاته
  let user = profile.email && profile.emailVerified
    ? await db.user.findFirst({ where: { contact: profile.email, contactType: "email" } })
    : null;
  if (!user) {
    user = await db.user.findFirst({
      where: { identities: { some: { provider: "google", providerAccountId: profile.sub } } },
    });
  }

  if (user) {
    if (user.status === "banned") {
      await writeAudit({ req, action: "auth-event", targetType: "user", targetId: user.id, meta: { event: "google-login-banned" } });
      return failRedirect(origin, "banned");
    }
    const hasIdentity = await db.authIdentity.findFirst({
      where: { provider: "google", providerAccountId: profile.sub, userId: user.id },
    });
    if (!hasIdentity) {
      await db.authIdentity.create({
        data: { provider: "google", providerAccountId: profile.sub, email: profile.email, userId: user.id },
      });
    }
  } else {
    // حساب جديد — اسم عرض من Google أو افتراضي، username فريد مشتق من sub
    const base = `go_${profile.sub.replace(/[^a-zA-Z0-9]/g, "").slice(0, 10).toLowerCase()}`.slice(0, 16);
    let username = base;
    for (let i = 0; i < 5; i++) {
      const clash = await db.user.findUnique({ where: { username } });
      if (!clash) break;
      username = `${base}${Math.floor(Math.random() * 9000 + 1000)}`.slice(0, 32);
    }
    user = await db.user.create({
      data: {
        name: profile.name || "مستخدم درعك",
        username,
        contact: profile.email && profile.emailVerified ? profile.email : null,
        contactType: profile.email && profile.emailVerified ? "email" : "none",
        avatar: profile.picture,
        identities: {
          create: { provider: "google", providerAccountId: profile.sub, email: profile.email },
        },
      },
    });
  }

  const token = await createSessionForUser(user.id, ipH, req.headers.get("user-agent"));
  await writeAudit({ req, actor: user, action: "auth-event", targetType: "user", targetId: user.id, meta: { event: "google-login" } });
  const res = NextResponse.redirect(`${origin}/#settings`);
  res.cookies.set("deraak_session", token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 14 * 86_400,
  });
  return res;
}
