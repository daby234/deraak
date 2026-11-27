import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { clientIpFrom, ipHash, encryptIp, maskIp, validIpOrNull } from "./ip";
import { mirrorBan, mirrorUnban } from "@/lib/mongo/banned-ip-store";

/**
 * حظر عناوين IP — قرار إشرافي بشري حصراً (لا حظر آلي أبداً من إشارات الإساءة):
 * - الفرض الحي: Prisma + SQLite — فحص مفهرس على بصمة HMAC في المسارات الحساسة
 *   (التسجيل، الدخول، البلاغات) قبل أي معالجة.
 * - الخصوصية: العنوان لا يُخزَّن نصاً إطلاقاً — بصمة HMAC للفرض + نسخة مشفرة
 *   AES-256-GCM للتحقيق الموثق + قناع عرض للقوائم.
 * - مرآة MongoDB اختيارية (نموذج BannedIP) تُكتب تلقائياً عند ضبط MONGODB_URI —
 *   وفشلها لا يؤثر على الفرض الحي (انظر src/lib/mongo/banned-ip-store.ts).
 * - الحظر المؤقت: expiresAt انقضى = غير محظور (فحص زمني عند كل طلب).
 * - IP إشارة ضعيفة: الحظر يمس كل من يشارك العنوان (NAT/شبكات مشتركة) — لذلك
 *   القرار بشري معلَّل وموثق في سجل التدقيق، مع حارس يمنع المدير من حظر عنوانه.
 */

export async function isIpBanned(ip: string | null): Promise<boolean> {
  if (!ip || ip === "unknown") return false;
  const h = await ipHash(ip);
  if (!h) return false;
  const row = await db.bannedIP.findUnique({ where: { ipHash: h }, select: { expiresAt: true } });
  if (!row) return false;
  return !row.expiresAt || row.expiresAt.getTime() > Date.now();
}

/** حارس موحّد للمسارات الحساسة — يعيد استجابة 403 جاهزة عند المحظور أو null للسماح */
export async function ipBanGuard(req: Request): Promise<NextResponse | null> {
  if (await isIpBanned(clientIpFrom(req))) {
    return NextResponse.json(
      { error: "الوصول مرفوض من هذا العنوان — إن كان ذلك خطأً فتواصل مع فريق الدرع عبر قنوات الدعم الرسمية" },
      { status: 403 }
    );
  }
  return null;
}

export async function banIp(
  raw: string,
  opts?: { reason?: string; expiresAt?: Date | null }
): Promise<{ ok: true; id: string; mask: string } | { ok: false; error: string }> {
  const ip = validIpOrNull(raw);
  if (!ip) return { ok: false, error: "عنوان IP غير صالح — أدخل عنواناً صريحاً (IPv4 أو IPv6)" };
  const reason = (opts?.reason ?? "").trim() || "Admin Ban";
  const expiresAt = opts?.expiresAt ?? null;
  if (expiresAt && expiresAt.getTime() <= Date.now()) {
    return { ok: false, error: "تاريخ الانتهاء يجب أن يكون في المستقبل" };
  }
  const h = await ipHash(ip);
  if (!h) return { ok: false, error: "تعذر توليد بصمة العنوان" };
  const ipEnc = await encryptIp(ip);
  const mask = maskIp(ip);
  const row = await db.bannedIP.upsert({
    where: { ipHash: h },
    update: { reason, expiresAt, ipEnc, ipMask: mask, bannedAt: new Date() },
    create: { ipHash: h, ipEnc, ipMask: mask, reason, expiresAt },
  });
  await mirrorBan(h, reason, expiresAt);
  return { ok: true, id: row.id, mask };
}

export async function unbanIp(id: string): Promise<boolean> {
  const row = await db.bannedIP.findUnique({ where: { id }, select: { ipHash: true } });
  if (!row) return false;
  await db.bannedIP.delete({ where: { id } });
  await mirrorUnban(row.ipHash);
  return true;
}

export async function listIpBans() {
  const rows = await db.bannedIP.findMany({ orderBy: { bannedAt: "desc" }, take: 200 });
  const now = Date.now();
  return rows.map((r) => ({
    id: r.id,
    mask: r.ipMask ?? "غير معروف",
    reason: r.reason,
    bannedAt: r.bannedAt,
    expiresAt: r.expiresAt,
    active: !r.expiresAt || r.expiresAt.getTime() > now,
  }));
}
