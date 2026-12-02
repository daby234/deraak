import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { mergeAccountDirectory, WORLD_ACCOUNT_DIRECTORY } from "@/lib/public-account-directory";
import { type SocialPlatform, type VerifiedAccountPublic } from "@/lib/social-verification";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_PLATFORMS: readonly SocialPlatform[] = ["instagram", "twitter", "tiktok", "youtube"];

/**
 * Public discovery catalog is always available even if the optional
 * VerifiedAccount DB is empty. Catalog presence is NOT live verification.
 * A DB outage is disclosed; it never silently marks reference profiles as
 * confirmed official profiles.
 */
export async function GET() {
  let rows: VerifiedAccountPublic[] = [];
  let dbAvailable = true;
  try {
    const stored = await db.verifiedAccount.findMany({
      orderBy: [{ platform: "asc" }, { username: "asc" }],
      take: 1000,
      select: {
        platform: true, username: true, displayName: true,
        source: true, createdAt: true,
      },
    });
    rows = stored
      .filter((r) => VALID_PLATFORMS.includes(r.platform as SocialPlatform))
      .map((r) => ({
        platform: r.platform as SocialPlatform,
        username: r.username.toLowerCase(),
        displayName: r.displayName,
        source: r.source,
        createdAt: r.createdAt.toISOString(),
      }));
  } catch (err) {
    // DB errors are operational events; no potentially sensitive error text
    // is echoed in the response or used to infer live verification status.
    console.error("[verified-accounts] catalog database unavailable", err);
    dbAvailable = false;
  }

  const accounts = dbAvailable ? mergeAccountDirectory(rows) : WORLD_ACCOUNT_DIRECTORY;
  return NextResponse.json(
    {
      accounts,
      total: accounts.length,
      verifiedDatabaseAvailable: dbAvailable,
      directoryOnly: !dbAvailable,
      note: "الحسابات في هذا الدليل مراجع عامة وليست توثيقاً مباشراً من المنصات. تحقق من الملف الرسمي بنفسك.",
    },
    { headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } }
  );
}
