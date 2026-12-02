import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { redactForStorage, checkLogExpiryFrom } from "@/lib/checks/redact";
import {
  scanUrl,
  scanPhone,
  scanMessage,
  extractHost,
  normalizePhone,
  extractUrlsFromText,
  extractPhonesFromText,
  type CommunityInfo,
  type ScanKind,
} from "@/lib/scanner";

const checkSchema = z.object({
  kind: z.enum(["url", "phone", "message"]),
  value: z.string().min(3, "النص المُدخل قصير جداً").max(5000, "النص طويل جداً"),
  // معرّف مجهول اختياري للمتصفح — يمكّن المستخدم من استعادة سجل فحوصاته من الخادم
  clientId: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{8,64}$/, "معرّف الجهاز غير صالح")
    .optional(),
});

/**
 * مفتاح مطابقة موحّد للأرقام: يقارن آخر 9 أرقام (الرقم الوطني)
 * حتى يطابق «0500000000» المحلي بلاغ «+966500000000» الدولي
 */
function phoneKey(v: string): string {
  const normalized = normalizePhone(v);
  const digits = normalized.replace(/\D/g, "");
  // A national number without a country code cannot safely be compared
  // against the last nine digits of every country. Only Saudi mobile local
  // numbers have an explicit, unambiguous local-to-international mapping.
  if (!normalized.startsWith("+") && /^05\d{8}$/.test(digits)) {
    return "966" + digits.slice(1);
  }
  return digits;
}

function buildCommunityMap(
  reports: Array<{ value: string; category: string }>,
  keyFn: (value: string) => string | null
): Record<string, CommunityInfo> {
  const map: Record<string, CommunityInfo> = {};
  for (const r of reports) {
    const key = keyFn(r.value);
    if (!key) continue;
    if (!map[key]) map[key] = { count: 0, categories: [] };
    map[key].count += 1;
    if (!map[key].categories.includes(r.category)) {
      map[key].categories.push(r.category);
    }
  }
  return map;
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = checkSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" },
        { status: 400 }
      );
    }
    const { kind, value } = parsed.data;
    const k: ScanKind = kind;

    let result;

    if (k === "url") {
      const reports = await db.threatReport.findMany({
        where: { kind: "url", status: { not: "rejected" } },
        select: { value: true, category: true },
        take: 1000,
      });
      const host = extractHost(value);
      const mine = reports.filter((r) => {
        const h = extractHost(r.value);
        return h && host && (h === host || r.value.trim() === value.trim());
      });
      const community: CommunityInfo | undefined = mine.length
        ? { count: mine.length, categories: [...new Set(mine.map((r) => r.category))] }
        : undefined;
      result = scanUrl(value, community);
    } else if (k === "phone") {
      const reports = await db.threatReport.findMany({
        where: { kind: "phone", status: { not: "rejected" } },
        select: { value: true, category: true },
        take: 1000,
      });
      const mine = reports.filter((r) => phoneKey(r.value) === phoneKey(value));
      const community: CommunityInfo | undefined = mine.length
        ? { count: mine.length, categories: [...new Set(mine.map((r) => r.category))] }
        : undefined;
      result = scanPhone(value, community);
    } else {
      // v3.6.1 — المرفوضة مستبعدة من كل المطابقة (الرئيسية وروابط/أرقام الرسالة)
      const [urlReports, phoneReports] = await Promise.all([
        db.threatReport.findMany({ where: { kind: "url", status: { not: "rejected" } }, select: { value: true, category: true }, take: 1000 }),
        db.threatReport.findMany({ where: { kind: "phone", status: { not: "rejected" } }, select: { value: true, category: true }, take: 1000 }),
      ]);
      const urlCommunities = buildCommunityMap(urlReports, (v) => extractHost(v));
      const phoneCommunities = buildCommunityMap(phoneReports, (v) => phoneKey(v));

      // روابط وأرقام الرسالة تُطابق البلاغات حتى لو اختلف نص الرابط قليلاً
      for (const u of extractUrlsFromText(value)) {
        const h = extractHost(u);
        if (h && !urlCommunities[h]) {
          const mine = urlReports.filter((r) => extractHost(r.value) === h);
          if (mine.length > 0) {
            urlCommunities[h] = {
              count: mine.length,
              categories: [...new Set(mine.map((r) => r.category))],
            };
          }
        }
      }
      for (const p of extractPhonesFromText(value)) {
        const n = phoneKey(p);
        if (!phoneCommunities[n]) {
          const mine = phoneReports.filter((r) => phoneKey(r.value) === n);
          if (mine.length > 0) {
            phoneCommunities[n] = {
              count: mine.length,
              categories: [...new Set(mine.map((r) => r.category))],
            };
          }
        }
      }

      result = scanMessage(value, { urlCommunities, phoneCommunities });
    }

    // تسجيل العملية — v3.4.6: قيمة نقية حصراً (الرسالة بلا أي محتوى نصي،
    // الرابط بمضيفه، الرقم مقنّعاً) + انتهاء احتفاظ معلن. خلاصة بنائية آمنة.
    const stored = redactForStorage(k, value);
    await db.checkLog.create({
      data: {
        kind: k,
        value: stored.value,
        summary: stored.summary,
        verdict: result.verdict,
        score: result.score,
        clientId: parsed.data.clientId ?? null,
        expiresAt: checkLogExpiryFrom(),
      },
    });

    return NextResponse.json({ result });
  } catch (err) {
    console.error("check error:", err);
    return NextResponse.json({ error: "حدث خطأ أثناء الفحص، حاول مجدداً" }, { status: 500 });
  }
}
