/**
 * v3.5.0 — الإثراء الاستخباري (Threat Intelligence Enrichment).
 *
 * القواعد الصارمة:
 * - لا مزود مهيأ = «غير متاح» صادق — لا يُقال «آمن» أو «خبيث» أبداً بلا
 *   نتيجة مزود حقيقية موثقة الاسم والوقت.
 * - لا تُرسل بيانات حساسة لأي مزود أبداً: أرقام هواتف، رسائل ضحايا، روابط
 *   بصيغتها الكاملة (قد تحمل رموز جلسة الضحية) — التعقيم يحصر الإرسال في
 *   «النطاق» أو «الهاش» أو «IP» العام حصراً، وبموافقة صريحة.
 * - ذاكرة تخزين مؤقتة للمؤشرات العامة فقط (نطاق/هاش/IP) بلا ربط بأي مستخدم
 *   وبلا محتوى استعلام — TTL محترم وسقف حجم.
 * - تعارض المزودين أو انتهاء الصلاحية يُعرض كما هو — لا توحيد زائف.
 * - لا استنتاج هوية أي شخص من IP ولا معاملة IP كهوية جهاز/حساب — شبكات
 *   الجوال وNAT تجعل ذلك مضللاً.
 */

export type EnrichKind = "domain" | "ip" | "hash" | "url" | "phone" | "message" | "email";

export interface ProviderDef {
  id: string;
  label: string;
  envVar: string;
  kinds: EnrichKind[];
  /** مضيف API الثابت — لا URL من المستخدم إطلاقاً (درع SSRF بالتصميم) */
  apiHost: string;
  ttlMs: number;
}

const PROVIDERS: ProviderDef[] = [
  { id: "virustotal", label: "VirusTotal", envVar: "VIRUSTOTAL_API_KEY", kinds: ["domain", "url", "hash", "ip"], apiHost: "www.virustotal.com", ttlMs: 30 * 60_000 },
  { id: "abuseipdb", label: "AbuseIPDB", envVar: "ABUSEIPDB_API_KEY", kinds: ["ip"], apiHost: "api.abuseipdb.com", ttlMs: 60 * 60_000 },
];

export interface ProviderStatus { id: string; label: string; configured: boolean; kinds: EnrichKind[] }
export function providerStatus(): ProviderStatus[] {
  return PROVIDERS.map((p) => ({ id: p.id, label: p.label, configured: Boolean(process.env[p.envVar]?.trim()), kinds: [...p.kinds] }));
}

export type EnrichStatus =
  | "not-applicable" | "unavailable" | "skipped-consent" | "checked" | "not-checked";

export interface EnrichVerdict {
  /** حالة صادقة واحدة — «آمن/خبيث» يُصدرها مزود حقيقي حصراً عبر checked */
  status: EnrichStatus;
  /** kind النوع المعقّم الذي سيُقيَّم فعلياً — null إن لم يصلح للإثراء */
  kind: EnrichKind | null;
  /** القيمة المطبَّعة المعقّمة (النطاق/الهاش/IP حصراً — لا استعلامات ولا رموز) */
  value: string | null;
  providers: Array<{ id: string; label: string; configured: boolean; verdict?: string; observedAt?: string; source?: string }>;
  note: string;
  /** عمر نتيجة الذاكرة إن وُجدت — الشفافية في تاريخ المصدر */
  cachedAt?: string;
}

/** تعقيم المؤشر: رابط → نطاق حصراً (المسار/الاستعلام/الرموز تُسقط قبل أي إرسال)؛ هاتف/رسالة → غير قابل للإثراء إطلاقاً */
export function sanitizeForEnrichment(kind: EnrichKind, raw: string): { kind: EnrichKind | null; value: string | null; reason: string } {
  const v = raw.trim();
  if (!v) return { kind: null, value: null, reason: "قيمة فارغة" };
  if (kind === "phone" || kind === "message") {
    return { kind: null, value: null, reason: "لا تُرسل أرقام هواتف أو رسائل شخصية لأي مزود — منع مطلق" };
  }
  if (kind === "url") {
    try {
      const u = new URL(/^[a-z]+:\/\//i.test(v) ? v : `http://${v}`);
      return { kind: "domain", value: u.host.toLowerCase(), reason: "الرابط عُقّم إلى نطاقه حصراً — المسار والاستعلام والرموز لم تُرسل" };
    } catch {
      return { kind: null, value: null, reason: "رابط غير قابل للتحليل" };
    }
  }
  if (kind === "domain") {
    if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(v)) {
      return { kind: null, value: null, reason: "صيغة نطاق غير صالحة" };
    }
    return { kind: "domain", value: v.toLowerCase(), reason: "نطاق عام" };
  }
  if (kind === "ip") {
    const v4 = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(v);
    // IPv6 يتطلب فوارز فعلية — سلسلة أرقام مجردة ليست عنواناً (قد تكون هاتفاً)
    const v6 = v.includes(":") && /^[0-9a-f]{1,4}(?:::{1,2}?[0-9a-f]{0,4}|:{1,2}[0-9a-f]{0,4}){1,7}$/i.test(v) && v.length <= 45;
    if (!v4 && !v6) {
      return { kind: null, value: null, reason: "صيغة IP غير صالحة" };
    }
    return { kind: "ip", value: v.toLowerCase(), reason: "عنوان IP — لا يُستنتج منه أي هوية شخص" };
  }
  if (kind === "hash") {
    if (!/^[a-fA-F0-9]{32}$|^[a-fA-F0-9]{40}$|^[a-fA-F0-9]{64}$/.test(v)) {
      return { kind: null, value: null, reason: "صيغة بصمة غير صالحة (md5/sha1/sha256)" };
    }
    return { kind: "hash", value: v.toLowerCase(), reason: "بصمة ملف — سلامة المادة لا أصالة المصدر" };
  }
  // email: معرف شخصي — لا يُرسل خارجياً افتراضياً
  return { kind: null, value: null, reason: "البريد الإلكتروني معرف شخصي — لا إثراء خارجي افتراضياً" };
}

// ═══ ذاكرة المؤشرات العامة — بلا ربط مستخدم وبلا محتوى استعلام ═══

interface CacheEntry { verdict: string; provider: string; ts: number }
const CACHE_MAX = 500;
const cache = new Map<string, CacheEntry>();

function cacheKey(providerId: string, kind: EnrichKind, value: string): string {
  return `${providerId}:${kind}:${value.toLowerCase()}`;
}

export function cacheGet(providerId: string, kind: EnrichKind, value: string, ttlMs: number): CacheEntry | null {
  const e = cache.get(cacheKey(providerId, kind, value));
  if (!e) return null;
  if (Date.now() - e.ts > ttlMs) { cache.delete(cacheKey(providerId, kind, value)); return null; }
  return e;
}

export function cacheSet(providerId: string, kind: EnrichKind, value: string, entry: Omit<CacheEntry, "ts">): void {
  if (cache.size >= CACHE_MAX) {
    // أقدم المدخلات أولاً — بلا استثناءات
    const oldest = [...cache.entries()].sort((a, b) => a[1].ts - b[1].ts).slice(0, Math.floor(CACHE_MAX / 5));
    for (const [k] of oldest) cache.delete(k);
  }
  cache.set(cacheKey(providerId, kind, value), { ...entry, ts: Date.now() });
}

/** خطاف اختبار حصراً — مزود وهمي واضح التسمية، لا يُشحن مع بيانات حقيقية */
export function registerProviderForTests(def: ProviderDef): void {
  PROVIDERS.push({ ...def, label: `${def.label} [TEST-FIXTURE]` });
}
export function __resetIntelForTests(): void {
  cache.clear();
  const idx = PROVIDERS.findIndex((p) => p.label.includes("[TEST-FIXTURE]"));
  if (idx >= 0) PROVIDERS.splice(idx, 1);
}

/** استعلام مزود مهيأ — مضيف ثابت، مهلة صارمة، فشل = not-checked (لا حكم) */
async function queryProvider(p: ProviderDef, kind: EnrichKind, value: string): Promise<{ verdict: string } | null> {
  const key = process.env[p.envVar]?.trim();
  if (!key) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const url =
      p.id === "virustotal"
        ? `https://${p.apiHost}/api/v3/${kind === "domain" ? "domains" : kind === "hash" ? "files" : kind === "ip" ? "ip_addresses" : "urls"}/${encodeURIComponent(value)}`
        : `https://${p.apiHost}/api/v4/report?ipAddress=${encodeURIComponent(value)}`;
    const res = await fetch(url, { headers: { "x-apikey": key, accept: "application/json" }, signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const j = (await res.json()) as Record<string, unknown>;
    if (p.id === "virustotal") {
      const attrs = (j.data as Record<string, unknown> | undefined)?.attributes as Record<string, unknown> | undefined;
      const stats = attrs?.last_analysis_stats as Record<string, number> | undefined;
      if (!stats) return null;
      const mal = stats.malicious ?? 0;
      const verdict = mal >= 3 ? "مزود يبلغ عن مؤشرات خبيثة" : mal === 0 ? "لا بلاغات سلبية عند المزود" : `بلاغات سلبية قليلة (${mal})`;
      return { verdict: `${verdict} — ${p.label}` };
    }
    const score = (j as { data?: { abuseConfidenceScore?: number } }).data?.abuseConfidenceScore;
    if (typeof score !== "number") return null;
    return { verdict: `AbuseIPDB ثقة إساءة ${score}% — لا هوية شخص` };
  } catch {
    return null; // فشل مزود = not-checked — لا حكم ولا تخمين
  }
}

/**
 * كتلة الإثراء الموحدة — تُحترم حدود كل حالة بصدق:
 * بلا مزود → unavailable؛ بلا موافقة → skipped-consent؛ هاتف/رسالة → not-applicable.
 */
export async function enrichIndicator(kind: EnrichKind, raw: string, consent: boolean): Promise<EnrichVerdict> {
  const status = providerStatus();
  const clean = sanitizeForEnrichment(kind, raw);
  const base = { kind: clean.kind, value: clean.value };
  if (!clean.kind || !clean.value) {
    return { ...base, status: "not-applicable", providers: status, note: clean.reason };
  }
  const applicable = status.filter((p) => p.configured && p.kinds.includes(clean.kind as EnrichKind));
  if (applicable.length === 0) {
    return {
      ...base,
      status: "unavailable",
      providers: status,
      note: "لا مزود سمعة مهيأ على الخادم (مفاتيح VIRUSTOTAL_API_KEY / ABUSEIPDB_API_KEY غائبة) — لا يُصدر حكم «آمن» أو «خبيث» بلا دليل؛ التقييم المحلي بالقواعد يبقى مرجعاً وحده",
    };
  }
  if (!consent) {
    return {
      ...base,
      status: "skipped-consent",
      providers: status,
      note: "مزود مهيأ ومتاح لكن لم تمنح موافقة صريحة على إرسال هذا المؤشر خارجياً — لا إرسال بلا موافقة",
    };
  }
  const results: EnrichVerdict["providers"] = [...status];
  let anyChecked = false;
  for (const p of PROVIDERS) {
    const isConfigured = Boolean(process.env[p.envVar]?.trim());
    if (!isConfigured || !p.kinds.includes(clean.kind as EnrichKind)) continue;
    const hit = cacheGet(p.id, clean.kind as EnrichKind, clean.value, p.ttlMs);
    if (hit) {
      const target = results.find((r) => r.id === p.id)!;
      target.verdict = hit.verdict;
      target.observedAt = new Date(hit.ts).toISOString();
      target.source = "ذاكرة المؤشرات العامة (بلا ربط مستخدم)";
      anyChecked = true;
      continue;
    }
    const q = await queryProvider(p, clean.kind as EnrichKind, clean.value);
    if (q) {
      cacheSet(p.id, clean.kind as EnrichKind, clean.value, { verdict: q.verdict, provider: p.label });
      const target = results.find((r) => r.id === p.id)!;
      target.verdict = q.verdict;
      target.observedAt = new Date().toISOString();
      target.source = "استعلام مباشر من المزود";
      anyChecked = true;
    } else {
      const target = results.find((r) => r.id === p.id)!;
      target.verdict = "غير مُتحقق — فشل الاستعلام";
      target.source = "محاولة استعلام فشلت — لا حكم";
    }
  }
  return {
    ...base,
    status: anyChecked ? "checked" : "not-checked",
    providers: results,
    note: anyChecked
      ? "نتائج المزودين مذكورة بأسمائهم ووقتها — أعمارها وتعارضها يُعرض كما هو"
      : "كل المزودين المهيأين فشل استعلامهم — الحالة «غير مُتحقق» وليست «آمنة»",
  };
}
