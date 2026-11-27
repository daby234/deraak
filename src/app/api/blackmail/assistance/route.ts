import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { checkSubmitRate } from "@/lib/blackmail/rate-limit";
import { generateAccessCode, generateReference, sha256Hex } from "@/lib/blackmail/crypto";
import { ASSISTANCE_TOPICS } from "@/lib/blackmail/constants";
import { getIP } from "@/lib/auth/ip";

export const runtime = "nodejs";

/**
 * POST /api/blackmail/assistance — طلب مساندة سرّي.
 * نفس فلسفة البلاغ: بلا اسم أو رقم إلزامي، قناة تواصل اختيارية بحتة،
 * لا إرسال تلقائي لأي جهة، ولا وعود بنتائج مضمونة.
 */
const bodySchema = z.object({
  topic: z.enum(ASSISTANCE_TOPICS),
  message: z.string().trim().min(15, "اكتب 15 حرفاً على الأقل حتى نفهم ما تحتاج").max(2000),
  contactPref: z.enum(["none", "email", "messenger", "inapp"]).default("none"),
  contactValue: z.string().trim().max(120).optional().or(z.literal("")),
});

export async function POST(request: Request) {
  const ip = getIP(request);
  const rate = await checkSubmitRate(ip);
  if (rate.unavailable) {
    return NextResponse.json(
      { error: "خدمة العدّ المشترك غير متاحة مؤقتاً — أعد المحاولة بعد قليل (رفض آمن)" },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSec ?? 30) } }
    );
  }
  if (!rate.allowed) {
    return NextResponse.json(
      { error: `طلبات كثيرة — حاول بعد ${rate.retryAfterSec ?? 60} ثانية` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec ?? 60) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 });
  }
  const d = parsed.data;

  let contactValue: string | null = null;
  if (d.contactPref !== "none") {
    const v = (d.contactValue ?? "").trim();
    if (!v) return NextResponse.json({ error: "اخترت قناة تواصل — اكتب عنوانها أو غيّر الاختيار إلى «بدون تواصل»" }, { status: 400 });
    if (d.contactPref === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
      return NextResponse.json({ error: "صيغة البريد الإلكتروني غير صحيحة" }, { status: 400 });
    }
    contactValue = v;
  }

  const accessCode = generateAccessCode();
  const reference = generateReference();

  try {
    const req = await db.assistanceRequest.create({
      data: {
        reference,
        accessHash: sha256Hex(accessCode),
        topic: d.topic,
        message: d.message,
        contactPref: d.contactPref,
        contactValue,
        status: "received",
      },
    });
    return NextResponse.json({ reference: req.reference, accessCode, createdAt: req.createdAt });
  } catch (e) {
    console.error("blackmail/assistance:", e);
    return NextResponse.json({ error: "تعذر حفظ الطلب الآن — أعد المحاولة" }, { status: 500 });
  }
}
