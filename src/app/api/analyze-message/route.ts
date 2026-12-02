import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { redactForStorage, checkLogExpiryFrom } from "@/lib/checks/redact";
import {
  analyzeMessage,
  FALLBACK_VERIFIED_ACCOUNTS,
  SOCIAL_PLATFORMS,
  type SocialPlatform,
} from "@/lib/social-verification";

/**
 * POST /api/analyze-message — محرك التحقق من الحسابات الرسمية «أوسرة وورم»
 * -----------------------------------------------------------------------
 * نقطة النهاية الرئيسية لمعالجة الرسائل (من الكود الأصلي المرسل من المستخدم):
 * يستقبل نصاً كاملاً، يستخرج روابط المنصات الاجتماعية منه، يحدد المنصة
 * واسم المستخدم، ثم يتحقق: هل الحساب رسمي موثق أم انتحال شخصية؟
 *
 * الفرق عن الكود الأصلي:
 *  - قاعدة الحسابات الموثقة حقيقية في SQLite (جدول VerifiedAccount) بدل المصفوفة الوهمية
 *  - كل تحليل يُسجَّل في CheckLog بمعرّف الجهاز المجهول — يظهر في سجل فحوصات المستخدم
 */

const analyzeSchema = z.object({
  message: z.string().min(3, "الرسالة قصيرة جداً").max(5000, "الرسالة طويلة جداً"),
  clientId: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{8,64}$/, "معرّف الجهاز غير صالح")
    .optional(),
});

/** جلب الحسابات الرسمية من قاعدة بيانات درعك مع خطة احتياطية إن كان الجدول فارغاً */
async function loadVerifiedByPlatform(): Promise<Record<SocialPlatform, string[]>> {
  const result = Object.fromEntries(SOCIAL_PLATFORMS.map((p) => [p, [] as string[]])) as Record<SocialPlatform, string[]>;
  try {
    const rows = await db.verifiedAccount.findMany({
      select: { platform: true, username: true },
    });
    for (const row of rows) {
      if (row.platform in result) {
        result[row.platform as SocialPlatform].push(row.username.toLowerCase());
      }
    }
  } catch {
    // تعذر الوصول لقاعدة البيانات — نستخدم القائمة الافتراضية
  }
  // خطة احتياطية: منصة بلا حسابات مسجلة → نستخدم بيانات التهيئة الأولية
  for (const platform of Object.keys(result) as SocialPlatform[]) {
    if (result[platform].length === 0) {
      result[platform] = FALLBACK_VERIFIED_ACCOUNTS[platform].map((u) => u.toLowerCase());
    }
  }
  return result;
}

export async function POST(request: Request) {
  try {
    const raw = await request.text();
    if (raw.length > 12000) return NextResponse.json({ error: "حجم الطلب كبير" }, { status: 413 });
    const body = JSON.parse(raw);
    const parsed = analyzeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" },
        { status: 400 }
      );
    }
    const { message, clientId } = parsed.data;

    const verifiedByPlatform = await loadVerifiedByPlatform();
    const analysis = analyzeMessage(message, verifiedByPlatform);

    // تسجيل التحليل — v3.4.6: لا يُخزَّن أي حرف من الرسالة إطلاقاً؛ خلاصة
    // بنائية (روابط/أرقام/طول) + انتهاء احتفاظ معلن. تاريخ المحادثات يعيش
    // محلياً على جهاز صاحبه حصراً.
    const stored = redactForStorage("message", message);
    await db.checkLog.create({
      data: {
        kind: "message",
        value: stored.value,
        summary: stored.summary,
        verdict: analysis.summary.verdict,
        score: analysis.summary.score,
        clientId: clientId ?? null,
        expiresAt: checkLogExpiryFrom(),
      },
    });

    return NextResponse.json(analysis, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("analyze-message error:", err);
    return NextResponse.json(
      { error: "حدث خطأ أثناء تحليل الرسالة، حاول مجدداً" },
      { status: 500 }
    );
  }
}
