import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  FALLBACK_VERIFIED_ACCOUNTS,
  SOCIAL_PLATFORMS,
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

const VALID_PLATFORMS: readonly SocialPlatform[] = SOCIAL_PLATFORMS;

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

    // Blend the curated baseline into existing installations, without touching
    // database rows, seeding claims or trusting unverified user input.
    const seen = new Set(accounts.map((a) => `${a.platform}:${a.username.toLowerCase()}`));
    for (const platform of SOCIAL_PLATFORMS) {
      for (const username of FALLBACK_VERIFIED_ACCOUNTS[platform]) {
        const key = `${platform}:${username.toLowerCase()}`;
        if (!seen.has(key)) {
          accounts.push({
            platform, username, displayName: null,
            source: "دليل درعك الأساسي (ليس تحققًا مباشرًا)", createdAt: "",
          });
          seen.add(key);
        }
      }
    }
    return NextResponse.json(
      { accounts, total: accounts.length },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[verified-accounts] GET:", err);
    // خطة احتياطية — نفس منهجية /api/analyze-message
    const accounts: VerifiedAccountPublic[] = (
      Object.keys(FALLBACK_VERIFIED_ACCOUNTS) as SocialPlatform[]
    ).flatMap((platform) =>
      FALLBACK_VERIFIED_ACCOUNTS[platform].map((username) => ({
        platform,
        username,
        displayName: null,
        source: "دليل درعك الأساسي (ليس تحققًا مباشرًا)",
        createdAt: "",
      }))
    );
    return NextResponse.json(
      { accounts, total: accounts.length, fallback: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  }
}
