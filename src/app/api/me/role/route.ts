import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth/session";
import { ownerFromRequest } from "@/lib/auth/owner-auth";
import { noStore } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/me/role — دور الجلسة للواجهة (v3.3.7).
 * رؤية اللوحات الإشرافية تشتق من الخادم حصراً: دور صريح + 2FA مفعلة على الحساب +
 * مؤشر mfaVerifiedAt خادمي على الجلسة الحالية (أُنجز تحقق عامل ثانٍ فعلي داخلها)
 * + حالة نشطة — لا كلمات فتح في العميل ولا sessionStorage. هذه الرؤية اتجاهية
 * فقط: الإذن الحقيقي يُتحقق خادمياً في كل مسار حتى لو حُيلت الواجهة.
 *
 * needsTotpEnrollment: صاحب دور إشرافي جلسته بلا ضمان عامل ثانٍ (دخول Google
 * مثلاً) — الواجهة تعرض توجيه تفعيل التحقق بخطوتين بدل لوحاته، فلا يُحبس
 * بلا طريق: يكمل التفعيل من الإعدادات فيُرفع المؤشر الخادمي وتعود اللوحات.
 *
 * v3.3.9 — جلسة المالك: تُعترف بها برؤية لوحات الإدارة والإساءة (canAdmin/
 * canAbuse) بلا صف مستخدم: authenticated يبقى false (لا حساب مستخدم دخلت به)،
 * والقناة نفسها موثقة في docs/OWNER-ACCESS.md. صلاحيات الجهة (canAuthority)
 * لا تمت إليها — دور شراكة منفصل بأسمائه حصراً.
 */
export async function GET(req: NextRequest) {
  const cur = await currentUser(req);
  const u = cur?.user;
  const supervisorRole = !!(u && (u.role === "admin" || u.role === "moderator" || u.role === "authority"));
  const assured = !!(supervisorRole && u!.status === "active" && u!.totpEnabledAt && cur!.mfaVerifiedAt);
  const owner = u ? null : await ownerFromRequest(req);
  return noStore(
    NextResponse.json({
      authenticated: !!u,
      role: u ? u.role : owner ? "owner" : null,
      canAdmin: owner ? true : assured && (u!.role === "admin" || u!.role === "moderator"),
      canAbuse: owner ? true : assured && (u!.role === "admin" || u!.role === "moderator"),
      canAuthority: assured && !owner,
      needsTotpEnrollment: supervisorRole && !assured,
    })
  );
}

export async function POST() {
  return NextResponse.json({ error: "طريقة غير مسموحة" }, { status: 405 });
}
