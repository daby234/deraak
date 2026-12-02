import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  type SocialPlatform,
  type VerifiedAccountPublic,
} from "@/lib/social-verification";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/verified-accounts — قائمة الحسابات الرسمية الموثقة (بيانات عامة)
 * ---------------------------------------------------------------------------
 * تخدم مكوّن «البحث عن حساب»: المستخدم يكتب اسم حساب، والواجهة تبحث في هذه
 * القائمة وتعرض بطاقة الحساب الرسمي أو رسالة «لم يتم العثور».
 *
 *  - يقرأ جدول VerifiedAccount من قاعدة بيانات درعك
 *  - يعرض الحقول العامة فقط (المنصة، الاسم، الاسم المعروض، المصدر، التاريخ)
 *  - عند تعذر القاعدة → قائمة الاحتياط الثابتة (FALLBACK) حتى لا تنكسر الواجهة
 */

const VALID_PLATFORMS: SocialPlatform[] = ["instagram", "twitter", "tiktok", "youtube"];

export async function GET() {
  try {
    const rows = await db.verifiedAccount.findMany({
      orderBy: [{ platform: "asc" }, { username: "asc" }],
      select: {
        platform: true,
        username: true,
        displayName: true,
        source: true,
        createdAt: true,
      },
    });

    const accounts: VerifiedAccountPublic[] = rows
      .filter((r) => VALID_PLATFORMS.includes(r.platform as SocialPlatform))
      .map((r) => ({
        platform: r.platform as SocialPlatform,
        username: r.username,
        displayName: r.displayName,
        source: r.source,
        createdAt: r.createdAt.toISOString(),
      }));

    return NextResponse.json(
      { accounts, total: accounts.length },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[verified-accounts] GET:", err);
    // A hard-coded sample list cannot prove account verification on DB failure.
    return NextResponse.json(
      { error: "تعذر الوصول إلى دليل الحسابات حالياً؛ حاول مجدداً لاحقاً" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
