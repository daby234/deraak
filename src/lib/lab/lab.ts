/**
 * v3.4.3 — منطق مختبر الأمن الأخلاقي (خادمياً حصراً):
 * تحقق ملكية النطاق، مفتاح الإيقاف الإداري، وأحداث الحدث للتدقيق.
 *
 * القواعد غير القابلة للتفاوض:
 * - لا فحص نشط إلا على نطاق مُتحقَّق من ملكيته خلال آخر 24 ساعة، والمفتاح
 *   الإداري للمالك مفعّلاً — المربع «أوافق» وحده لا يثبت شيئاً.
 * - إثبات الملكية: نشر رمز عشوائي في TXT DNS أو /.well-known/deraak-verify.txt
 *   — دليل تحكم فعلي بالاتصال بالعلامة، يُعاد التحقق خادمياً في كل مهمة.
 * - استبدال النطاق بعد الموافقة أو انتهاء التفويض → رفض فوري (نطاق المفتاح
 *   هو المُخزَّن نفسه، لا ما كتبه الطالب في الطلب).
 * - الأحداث تُسجَّل على مستوى الحدث بلا أي محتوى فحص.
 */
import { randomBytes } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { db } from "@/lib/db";
import { guardedGet } from "@/lib/ai/ssrf";
import { limitKeyedSharedStrict, type StrictRateVerdict } from "@/lib/auth/rate-limit";

const CHALLENGE_TTL_MS = 2 * 60 * 60 * 1000; // التحدي صالح ساعتين
const VERIFIED_TTL_MS = 24 * 60 * 60 * 1000; // التفويض النشط 24 ساعة من التحقق
const VERIFY_PREFIX = "deraak-verify";

/* ═══ مفتاح الإيقاف الإداري — ServerSecret: غياب القيمة = مُعطّل ═══ */

const KILL_SWITCH_KEY = "lab-active-enabled";

export async function labActiveEnabled(): Promise<boolean> {
  try {
    const row = await db.serverSecret.findUnique({ where: { key: KILL_SWITCH_KEY } });
    return row?.value === "true";
  } catch {
    // تعثر القراءة → المبدأ الآمن: الفحص النشط متوقف
    return false;
  }
}

export async function setLabActiveEnabled(enabled: boolean): Promise<void> {
  await db.serverSecret.upsert({
    where: { key: KILL_SWITCH_KEY },
    update: { value: enabled ? "true" : "false" },
    create: { key: KILL_SWITCH_KEY, value: enabled ? "true" : "false" },
  });
}

/* ═══ أحداث الحدث — بلا محتوى ═══ */

export async function logLabEvent(kind: string, outcome: string, domain: string | null, detail = ""): Promise<void> {
  try {
    await db.labEvent.create({
      data: { kind, outcome, domain, detail: detail.slice(0, 200) },
    });
  } catch {
    /* التدقيق تحسيني — تعثره لا يعطل مسار الأمان نفسه */
  }
}

/* ═══ إصدار تحدي ملكية ═══ */

export async function issueDomainChallenge(domain: string, requesterIpHash: string | null): Promise<{ token: string; expiresAt: Date }> {
  const token = `${VERIFY_PREFIX}-${randomBytes(16).toString("hex")}`;
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);
  // سابقة pending لنفس النطاق تُستبدل برمز جديد (البقاء على الأحدث)
  await db.labVerification.updateMany({ where: { domain, status: "pending" }, data: { status: "revoked" } });
  await db.labVerification.create({
    data: { domain, token, status: "pending", requesterIpHash, expiresAt },
  });
  return { token, expiresAt };
}

export interface VerifyOutcome {
  ok: boolean;
  method?: "txt" | "well-known";
  reason?: string;
}

/** التحقق الفعلي من التحدي — DNS TXT أولاً ثم ملف .well-known عبر GET مصان */
export async function verifyDomainOwnership(domain: string): Promise<VerifyOutcome> {
  const pending = await db.labVerification.findFirst({
    where: { domain, status: "pending", expiresAt: { gt: new Date() } },
    orderBy: { requestedAt: "desc" },
  });
  if (!pending) {
    return { ok: false, reason: "لا تحدٍّ ساري — اطلب رمزاً جديداً أولاً" };
  }

  // 1) TXT: "deraak-verify-xxxx" أو "deraak-verify=xxxx"
  try {
    const txts = await resolveTxt(domain);
    const flat = txts.map((chunks) => chunks.join(""));
    const hit = flat.find((t) => t.trim().toLowerCase().includes(pending.token.toLowerCase()));
    if (hit) {
      return finishVerification(pending.id, "txt", domain);
    }
  } catch {
    /* لا TXT — ننتقل للطريقة الثانية بصدق */
  }

  // 2) ملف تحقق على https://domain/.well-known/deraak-verify.txt
  const res = await guardedGet(`https://${domain}/.well-known/deraak-verify.txt`, {
    timeoutMs: 8000,
    maxBytes: 2048,
    accept: "text/plain",
  });
  if (res.ok && res.bodySample?.toLowerCase().includes(pending.token.toLowerCase())) {
    return finishVerification(pending.id, "well-known", domain);
  }

  await logLabEvent("verify-fail", "failed", domain, res.ok ? "الرمز غير موجود في الملف/DNS" : res.reason?.slice(0, 100) || "");
  return { ok: false, reason: "لم يُعثر على الرمز في TXT ولا في ملف التحقق — تأكد من النشر ثم أعد المحاولة" };
}

async function finishVerification(id: string, method: "txt" | "well-known", domain: string): Promise<VerifyOutcome> {
  const now = new Date();
  await db.labVerification.update({
    where: { id },
    data: { status: "verified", method, verifiedAt: now, expiresAt: new Date(now.getTime() + VERIFIED_TTL_MS) },
  });
  await logLabEvent("verify-success", "completed", domain, `الطريقة: ${method}`);
  return { ok: true, method };
}

/** بوابة كل مهمة نشطة: نطاق متحقَّق منه ساري + إعادة فحص فعلية قبل التنفيذ */
export async function requireVerifiedDomain(domain: string): Promise<{ ok: true; recordId: string } | { ok: false; reason: string; code: number }> {
  if (!(await labActiveEnabled())) {
    await logLabEvent("kill-switch", "rejected", domain, "الفحص النشط معطّل إدارياً");
    return { ok: false, reason: "الفحص النشط للمختبر معطّل حالياً من إدارة المنصة (مفتاح الإيقاف الإداري)", code: 503 };
  }
  const record = await db.labVerification.findFirst({
    where: { domain, status: "verified", expiresAt: { gt: new Date() } },
    orderBy: { verifiedAt: "desc" },
  });
  if (!record || !record.verifiedAt || Date.now() - record.verifiedAt.getTime() > VERIFIED_TTL_MS) {
    return { ok: false, reason: "لا تفويض نشط صالح لهذا النطاق — أثبت الملكية أولاً (التحقق يُعاد قبل كل مهمة)", code: 403 };
  }
  return { ok: true, recordId: record.id };
}

/* ═══ v3.6.0 — حصة موارد لكل نطاق: المخطط يشترط «resource quotas» ═══
 * النطاق المفحوص قد يخدم مستخدمين حقيقيين — لا يتحمل أكثر من 6 مهام نشطة/ساعة
 * مهما تعددت آيبيهات الطالبين. العدّ مشترك ذري fail-closed: تعطل الخلفية = رفض آمن. */
const DOMAIN_TASKS_MAX = 6;
const DOMAIN_TASKS_WINDOW_MS = 60 * 60 * 1000;

export async function requireDomainQuota(domain: string): Promise<{ ok: true } | { ok: false; status: number; reason: string }> {
  let v: StrictRateVerdict;
  try {
    v = await limitKeyedSharedStrict(`lab:domain:${domain}:h1`, DOMAIN_TASKS_MAX, DOMAIN_TASKS_WINDOW_MS);
  } catch {
    v = { allowed: false, retryAfterSec: 60, unavailable: true };
  }
  if (!v.allowed) {
    const degraded = v.unavailable === true;
    await logLabEvent("quota", "rejected", domain, degraded ? "العد المشترك غير متاح — رفض آمن" : `تجاوز حصة ${DOMAIN_TASKS_MAX} مهام/ساعة للنطاق`);
    return {
      ok: false,
      status: degraded ? 503 : 429,
      reason: degraded
        ? "خدمة العد المشترك غير متاحة مؤقتاً — رفض آمن (لا فحص نشط دون عدّ موثوق)"
        : `تجاوز هذا النطاق حصة الفحص (${DOMAIN_TASKS_MAX} مهام/ساعة) — النطاق يخدم زواراً حقيقيين؛ انتظر قليلاً بدل إثقاله`,
    };
  }
  return { ok: true };
}

/** تحديث آخر استخدام + تدقيق */
export async function noteLabUsage(recordId: string, domain: string, kind: string, outcome: string, detail = ""): Promise<void> {
  try {
    await db.labVerification.update({ where: { id: recordId }, data: { lastUsedAt: new Date() } });
  } catch {
    /* تحسيني */
  }
  await logLabEvent(kind, outcome, domain, detail);
}
