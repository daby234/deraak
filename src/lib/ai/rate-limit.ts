/**
 * v3.4.3 — محدد معدل نقاط الذكاء الاصطناعي — طبقتان:
 *
 * 1) طبقة ذاكرة سريعة لكل عملية (نافذة منزلقة) — أول حاجز بلا تكلفة.
 * 2) طبقة مشتركة ذرية عبر القاعدة (نموذج RateLimitBucket) — تتفق مثيلات
 *    النشر المتعدد على العد نفسه، بمفاتيح بصمة HMAC بلا IP خام.
 *
 * سياسة الفشل الآمن (fail-safe) موثقة لكل نوع:
 * - المساعدة الطارئة (chat): تعطل الخلفية المشتركة → تخفيض موثق للذاكرة
 *   مع شارة degraded — المساعدة لا تُقطع بسبب تعطل بنية، لكن بوضع محدود واضح.
 * - النقاط الثقيلة/المكلفة (vision، analysis، filescan، lab): fail-closed
 *   صارم — تعطل الخلفية المعلنة يحجب حتى تعود (منع استنزاف الميزانية).
 * - ميزانية يومية منفصلة للصور وللطلبات المكلفة تُنفذ عبر العدادات المشتركة.
 */
import { limitKeyed, limitKeyedShared, limitKeyedSharedStrict, type StrictRateVerdict } from "@/lib/auth/rate-limit";
import { ipHash } from "@/lib/auth/ip";

interface Bucket {
  minute: number[];
  hour: number[];
}

/** v3.4.3 — الحاوية لكل (نوع + معرف) وليس للمعرف وحده: حدود كل أداة
 *  مستقلة فعلاً كما صُممت، فلا يجعل السقف الأدنى (الابتزاز/الصور) سقفاً
 *  مشتركاً لكل أدوات الذكاء الاصطناعي مجتمعة (خلل موروث مُصلَح هنا). */
const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

function bucketKey(ip: string, kind: AiRateKind): string {
  return `${kind}:${ip}`;
}

function sweep() {
  const now = Date.now();
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, b] of buckets) {
    b.minute = b.minute.filter((t) => now - t < MIN);
    b.hour = b.hour.filter((t) => now - t < HOUR);
    if (b.minute.length === 0 && b.hour.length === 0) buckets.delete(k);
  }
}

export interface RateVerdict {
  allowed: boolean;
  retryAfterSec?: number;
  /** true = الخلفية المشتركة تعطلت وتم التخفيض للذاكرة — تعلن للواجهة بصدق */
  degraded?: boolean;
}

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** الحدود: لكل نوع (دقيقة/ساعة) + ميزانية يومية للمكلف منها */
const LIMITS = {
  chat: { perMin: 10, perHour: 50, perDay: 150 },
  detect: { perMin: 8, perHour: 40, perDay: 120 },
  blackmail: { perMin: 4, perHour: 14, perDay: 40, vision: true },
  filescan: { perMin: 6, perHour: 24, perDay: 60 },
  assess: { perMin: 8, perHour: 40, perDay: 120 },
  guide: { perMin: 8, perHour: 40, perDay: 120 },
  analysis: { perMin: 5, perHour: 20, perDay: 60 },
  incident: { perMin: 5, perHour: 20, perDay: 60 },
  intel: { perMin: 6, perHour: 24, perDay: 80 },
  lab: { perMin: 6, perHour: 14, perDay: 30 },
  // v3.5.0 — الوكيل السيبراني: محادثة متعددة الأدوار — سقف أرحمن من المكلفة وأشد من المساعد
  agent: { perMin: 10, perHour: 40, perDay: 120 },
} as const;

export type AiRateKind = keyof typeof LIMITS;

const DAILY_BUDGETS = {
  vision: Number(process.env.AI_VISION_DAILY_LIMIT ?? "40"), // صورة/يوم لكل مستخدم IP
  expensive: Number(process.env.AI_EXPENSIVE_DAILY_LIMIT ?? "80"), // استدعاءات مكلفة/يوم
};

function isVisionKind(kind: AiRateKind): boolean {
  return Boolean((LIMITS[kind] as { vision?: boolean }).vision);
}

function isExpensive(kind: AiRateKind): boolean {
  return kind === "analysis" || kind === "incident" || kind === "intel" || kind === "blackmail";
}

/** الطبقة السريعة — ذاكرة العملية (تُستخدم أيضاً كحاجز أول قبل المشتركة) */
export function checkAiRate(ip: string, kind: AiRateKind): RateVerdict {
  sweep();
  const now = Date.now();
  const key = bucketKey(ip, kind);
  const b = buckets.get(key) ?? { minute: [], hour: [] };
  b.minute = b.minute.filter((t) => now - t < MIN);
  b.hour = b.hour.filter((t) => now - t < HOUR);

  const { perMin, perHour } = LIMITS[kind];
  if (b.minute.length >= perMin || b.hour.length >= perHour) {
    buckets.set(key, b);
    const retryAfterSec = b.minute.length >= perMin ? 60 : Math.max(60, Math.ceil((HOUR - (now - (b.hour[0] ?? now))) / 1000));
    return { allowed: false, retryAfterSec };
  }

  b.minute.push(now);
  b.hour.push(now);
  buckets.set(key, b);
  return { allowed: true };
}

function verdictFromStrict(v: StrictRateVerdict, soft: boolean): RateVerdict {
  if (v.allowed) return { allowed: true };
  if (v.unavailable && soft) {
    // المسار الطارئ: خلفية معلنة معطلة → تخفيض موثق، بلا حجب كامل
    return { allowed: true, degraded: true };
  }
  return { allowed: false, retryAfterSec: v.retryAfterSec, degraded: v.unavailable };
}

/**
 * البوابة الموحدة: طبقة ذاكرة أولاً ثم المشتركة ثم الميزانية اليومية.
 * keys: بصمة HMAC للـ IP — لا عنوان خام في القاعدة أبداً.
 */
export async function checkAiRateShared(ip: string, kind: AiRateKind): Promise<RateVerdict> {
  // 1) الطبقة السريعة — الرفض هنا لا يستهلك عداداً مشتركاً أصلاً
  const mem = checkAiRate(ip, kind);
  if (!mem.allowed) return mem;

  const soft = kind === "chat"; // المساعدة الطارئة فقط تُخفَّض عند تعطل الخلفية
  let hash: string | null = null;
  try {
    hash = await ipHash(ip);
  } catch {
    // فشل توليد البصمة (تعطل سر الخادم/القاعدة) — لا نُسقط الاستثناء أبداً:
    hash = null;
  }
  if (!hash) {
    // تعذر توليد البصمة → الذاكرة وحدها: ناعم = مسموح موثق، صارم = حجب آمن
    return soft ? { ...mem, degraded: true } : { allowed: false, retryAfterSec: 60 };
  }

  // 2) المشتركة: نافذة الدقيقة والساعة
  const minuteVerdict = verdictFromStrict(
    await limitKeyedSharedStrict(`ai:${kind}:${hash}:m`, LIMITS[kind].perMin, MIN),
    soft,
  );
  if (!minuteVerdict.allowed || minuteVerdict.degraded) {
    // degraded = خلفية معطلة والمسار ناعم — نكمل بذاكرة فقط (أعيد فحصها تم)
    return minuteVerdict;
  }
  const hourVerdict = verdictFromStrict(
    await limitKeyedSharedStrict(`ai:${kind}:${hash}:h`, LIMITS[kind].perHour, HOUR),
    soft,
  );
  if (!hourVerdict.allowed || hourVerdict.degraded) return hourVerdict;

  // 3) الميزانية اليومية — الصور مكلفة أكثر من النص
  const dayLimit = isVisionKind(kind) ? DAILY_BUDGETS.vision : isExpensive(kind) ? DAILY_BUDGETS.expensive : LIMITS[kind].perDay;
  if (dayLimit > 0) {
    const dayVerdict = verdictFromStrict(
      await limitKeyedSharedStrict(`ai:day:${isVisionKind(kind) ? "vision" : "general"}:${hash}`, dayLimit, DAY),
      soft,
    );
    if (!dayVerdict.allowed) {
      return { ...dayVerdict, retryAfterSec: Math.min(dayVerdict.retryAfterSec ?? 3600, 3600) };
    }
    if (dayVerdict.degraded) return dayVerdict;
  }

  return { allowed: true };
}
