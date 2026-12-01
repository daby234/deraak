import { NextRequest, NextResponse } from "next/server";
import { noStore } from "@/lib/auth/admin-auth";
import { ownerFromRequest } from "@/lib/auth/owner-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/owner/session — فحص جلسة المالك للواجهة (v3.3.9).
 * هذه الرؤية اتجاهية فقط — الإذن الحقيقي يتحقق خادمياً في كل مسار إشرافي.
 * لا معلومات حساسة هنا: وصف الحساب للعرض داخل لوحة المالك حصراً.
 */
export async function GET(req: NextRequest) {
  const owner = await ownerFromRequest(req);
  if (!owner) {
    return noStore(NextResponse.json({ ok: false }, { status: 401 }));
  }
  return noStore(NextResponse.json({ ok: true, label: owner.label, mfaEnabled: owner.mfaEnabled }));
}

export async function POST() {
  return NextResponse.json({ error: "طريقة غير مسموحة" }, { status: 405 });
}
