/**
 * طبقة مصادر استخبارات التهديدات الحقيقية — بدون أي مفاتيح إجبارية.
 *
 * المصادر المجانية المباشرة (تعمل فوراً):
 *   - Phishing Army: قائمة نطاقات تصيّد مجمّعة من PhishTank وOpenPhish وCERT.PL
 *     وPhishunt وurlscan.io وPhishStats وStalkPhish وURLAbuse (تُحدَّث مستمرة)
 *   - Botvrij.eu: قائمة مضيفات توزيع برمجيات خبيثة (OSINT مجاني)
 *   - RDAP: بيانات تسجيل النطاق الرسمية (عمر النطاق) عبر rdap.org
 *
 * المصادر الاختيارية (تُفعّل تلقائياً عند توفر المفتاح في متغيرات البيئة
 * على الخادم فقط ولا تُكشف للمستخدم أبداً):
 *   - URLHAUS_API_KEY → abuse.ch URLhaus (برمجيات خبيثة)
 *   - GSB_API_KEY     → Google Safe Browsing (تصيّد + برمجيات خبيثة + برمجيات غير مرغوبة)
 */

const PHISHING_ARMY_URL = "https://phishing.army/download/phishing_army_blocklist_extended.txt";
const BOTVRIJ_DOMAINS_URL = "https://www.botvrij.eu/data/ioclist.domain";

const PHISHING_FEED_TTL = 6 * 60 * 60 * 1000; // 6 ساعات
const MALWARE_FEED_TTL = 12 * 60 * 60 * 1000; // 12 ساعة
const RDAP_TTL = 24 * 60 * 60 * 1000; // 24 ساعة لكل نطاق
// Shared feed refreshes keep their own timeout; one caller cannot cancel all readers.
const FETCH_TIMEOUT = 20_000;
function lookupSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export interface FeedMeta {
  id: string;
  name: string;
  url: string;
  count: number;
  fetchedAt: string;
}

interface FeedCache {
  data: Set<string>;
  fetchedAt: number;
}

// ---------- قائمة التصيّد (Phishing Army) ----------
let phishingCache: FeedCache | null = null;
let phishingInflight: Promise<FeedCache> | null = null;

function parseDomainLine(line: string): string | null {
  let l = line.trim().toLowerCase();
  if (!l || l.startsWith("#")) return null;
  // صيغة hosts: "0.0.0.0 domain" — خذ العمود الأخير
  if (/\s/.test(l)) l = l.split(/\s+/).pop() ?? "";
  l = l.replace(/^https?:\/\//, "").split("/")[0].split(":")[0];
  if (!l.includes(".") || l.length < 4 || l.length > 253) return null;
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(l)) return null;
  return l;
}

async function fetchPhishingArmy(): Promise<FeedCache> {
  const res = await fetch(PHISHING_ARMY_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const set = new Set<string>();
  for (const line of text.split("\n")) {
    const d = parseDomainLine(line);
    if (d) {
      set.add(d);
      if (d.startsWith("www.")) set.add(d.slice(4));
    }
  }
  if (set.size < 1000) throw new Error("القائمة قصيرة بشكل غير طبيعي — رفض");
  return { data: set, fetchedAt: Date.now() };
}

/** قائمة نطاقات التصيّد — تعيد null عند عدم التوفر (ولا تُختلق نتائج أبداً) */
export async function getPhishingDomains(): Promise<{ set: Set<string> | null; meta: FeedMeta | null }> {
  const meta = (c: FeedCache): FeedMeta => ({
    id: "phishing-army",
    name: "Phishing Army (PhishTank, OpenPhish, CERT.PL +6)",
    url: "https://phishing.army",
    count: c.data.size,
    fetchedAt: new Date(c.fetchedAt).toISOString(),
  });
  if (phishingCache && Date.now() - phishingCache.fetchedAt < PHISHING_FEED_TTL) {
    return { set: phishingCache.data, meta: meta(phishingCache) };
  }
  if (!phishingInflight) {
    phishingInflight = fetchPhishingArmy()
      .then((c) => {
        phishingCache = c;
        return c;
      })
      .finally(() => {
        phishingInflight = null;
      });
  }
  try {
    const c = await phishingInflight;
    return { set: c.data, meta: meta(c) };
  } catch {
    // فشل التحديث: استخدم النسخة القديمة إن وجدت (stale-if-error)، وإلا null صريح
    if (phishingCache) return { set: phishingCache.data, meta: meta(phishingCache) };
    return { set: null, meta: null };
  }
}

// ---------- قائمة البرمجيات الخبيثة (Botvrij.eu) ----------
let malwareCache: FeedCache | null = null;
let malwareInflight: Promise<FeedCache> | null = null;

async function fetchBotvrij(): Promise<FeedCache> {
  const res = await fetch(BOTVRIJ_DOMAINS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const set = new Set<string>();
  for (const line of text.split("\n")) {
    const d = parseDomainLine(line.split(";")[0]);
    if (d) set.add(d);
  }
  if (set.size < 100) throw new Error("القائمة قصيرة — رفض");
  return { data: set, fetchedAt: Date.now() };
}

export async function getMalwareHosts(): Promise<{ set: Set<string> | null; meta: FeedMeta | null }> {
  const meta = (c: FeedCache): FeedMeta => ({
    id: "botvrij",
    name: "Botvrij.eu OSINT (مضيفات برمجيات خبيثة)",
    url: "https://www.botvrij.eu",
    count: c.data.size,
    fetchedAt: new Date(c.fetchedAt).toISOString(),
  });
  if (malwareCache && Date.now() - malwareCache.fetchedAt < MALWARE_FEED_TTL) {
    return { set: malwareCache.data, meta: meta(malwareCache) };
  }
  if (!malwareInflight) {
    malwareInflight = fetchBotvrij()
      .then((c) => {
        malwareCache = c;
        return c;
      })
      .finally(() => {
        malwareInflight = null;
      });
  }
  try {
    const c = await malwareInflight;
    return { set: c.data, meta: meta(c) };
  } catch {
    if (malwareCache) return { set: malwareCache.data, meta: meta(malwareCache) };
    return { set: null, meta: null };
  }
}

// ---------- RDAP: عمر النطاق ----------
interface RdapInfo {
  registrationDate?: string;
  registrar?: string;
  ageDays?: number;
}
const rdapCache = new Map<string, { info: RdapInfo | null; error?: string; at: number }>();

/** سجلات RDAP المباشرة لامتدادات شائعة — احتياط عند فشل rdap.org */
function directRdapUrls(domain: string): string[] {
  const tld = domain.split(".").pop() ?? "";
  const urls: string[] = [`https://rdap.org/domain/${domain}`];
  if (tld === "com") urls.push(`https://rdap.verisign.com/com/v1/domain/${domain}`);
  else if (tld === "net") urls.push(`https://rdap.verisign.com/net/v1/domain/${domain}`);
  else if (tld === "org") urls.push(`https://rdap.publicinterestregistry.org/rdap/domain/${domain}`);
  else if (["io", "ai", "app", "dev", "co", "me", "tv", "xyz", "online", "site"].includes(tld)) {
    urls.push(`https://rdap.identitydigital.services/rdap/domain/${domain}`);
  }
  return urls;
}

export async function getDomainRdapInfo(
  domain: string, signal?: AbortSignal
): Promise<{ info: RdapInfo | null; error?: string }> {
  signal?.throwIfAborted();
  const hit = rdapCache.get(domain);
  if (hit && Date.now() - hit.at < RDAP_TTL) {
    return { info: hit.info, error: hit.error };
  }

  const parseRdap = async (res: Response): Promise<RdapInfo | null> => {
    if (res.status === 404) throw new Error("NO_REGISTRATION");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as {
      events?: Array<{ eventAction?: string; eventDate?: string }>;
      entities?: Array<{ roles?: string[]; vcardArray?: unknown[] }>;
    };
    const reg = json.events?.find((e) => e.eventAction === "registration")?.eventDate;
    const registrarEntity = json.entities?.find((e) => e.roles?.includes("registrar"));
    let registrar: string | undefined;
    const vcard = registrarEntity?.vcardArray?.[1];
    if (Array.isArray(vcard)) {
      const fn = vcard.find((f) => Array.isArray(f) && f[0] === "fn");
      if (fn && typeof fn[3] === "string") registrar = fn[3];
    }
    const info: RdapInfo = {};
    if (reg) {
      const d = new Date(reg);
      if (!Number.isNaN(d.getTime())) {
        info.registrationDate = d.toISOString();
        info.ageDays = Math.floor((Date.now() - d.getTime()) / 86_400_000);
      }
    }
    if (registrar) info.registrar = registrar;
    return info.registrationDate || info.registrar ? info : null;
  };

  let lastError = "";
  for (const u of directRdapUrls(domain)) {
    try {
      const res = await fetch(u, {
        headers: { Accept: "application/rdap+json", "User-Agent": "DeraakScanner/1.2" },
        signal: lookupSignal(8000, signal),
        redirect: "follow",
      });
      const info = await parseRdap(res);
      if (info) {
        rdapCache.set(domain, { info, at: Date.now() });
        return { info, error: undefined };
      }
      lastError = "لا توجد بيانات تسجيل في استجابة RDAP";
      break; // استجابة صالحة لكن بلا بيانات — لا داعي للمصدر التالي
    } catch (e) {
      signal?.throwIfAborted();
      lastError = e instanceof Error ? e.message : "خطأ";
      if (lastError === "NO_REGISTRATION") {
        const out = { info: null, error: "النطاق غير مسجل أو بلا بيانات RDAP" };
        rdapCache.set(domain, { ...out, at: Date.now() });
        return out;
      }
      // جرب السجل المباشر التالي
    }
  }

  const out = { info: null, error: `تعذر الوصول لسجل النطاق (${lastError})` };
  // فشل الاتصال يُخزَّن دقيقة فقط حتى لا يُحجب إعادة المحاولة طويلاً
  rdapCache.set(domain, { ...out, at: Date.now() - RDAP_TTL + 60_000 });
  return out;
}

// ---------- CINS Army: قائمة IPs الخبيثة ----------
let cinsCache: FeedCache | null = null;
let cinsInflight: Promise<FeedCache> | null = null;

async function fetchCins(): Promise<FeedCache> {
  const res = await fetch("https://cinsscore.com/list/ci-badguys.txt", {
    signal: AbortSignal.timeout(FETCH_TIMEOUT),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const set = new Set<string>();
  for (const line of text.split("\n")) {
    const ip = line.trim();
    if (ip && !ip.startsWith("#") && /^\d+\.\d+\.\d+\.\d+$/.test(ip)) set.add(ip);
  }
  if (set.size < 1000) throw new Error("القائمة قصيرة — رفض");
  return { data: set, fetchedAt: Date.now() };
}

/** قائمة CINS Army للـ IPs المرتبطة بالبرمجيات الخبيثة والبوتنتات */
export async function getCinsBadIps(): Promise<{ set: Set<string> | null; meta: FeedMeta | null }> {
  const meta = (c: FeedCache): FeedMeta => ({
    id: "cins-army",
    name: "CINS Army (IPs خبيثة نشطة)",
    url: "https://cinsscore.com",
    count: c.data.size,
    fetchedAt: new Date(c.fetchedAt).toISOString(),
  });
  if (cinsCache && Date.now() - cinsCache.fetchedAt < PHISHING_FEED_TTL) {
    return { set: cinsCache.data, meta: meta(cinsCache) };
  }
  if (!cinsInflight) {
    cinsInflight = fetchCins()
      .then((c) => {
        cinsCache = c;
        return c;
      })
      .finally(() => {
        cinsInflight = null;
      });
  }
  try {
    const c = await cinsInflight;
    return { set: c.data, meta: meta(c) };
  } catch {
    if (cinsCache) return { set: cinsCache.data, meta: meta(cinsCache) };
    return { set: null, meta: null };
  }
}

// ---------- AlienVault OTX (مجاني بدون مفتاح — من THREAT_FEEDS في محرك المستخدم) ----------
/**
 * OTX — منصة استخبارات تهديدات مجتمعية مجانية بالكامل (لا تحتاج مفتاحاً):
 * «نبضات» (pulses) يشارك فيها باحثو أمن حقيقيون مؤشرات اعتداء موثقة.
 * نبضات > 0 على الرابط/المضيف = دليل خارجي قاطع على الخطر.
 */
export interface OtxInfo {
  pulses: number;
  pulseNames: string[];
  malwareFamilies: string[];
  adversaries: string[];
}

const OTX_TTL = 60 * 60 * 1000; // ساعة لكل مؤشر
const otxCache = new Map<string, { result: OtxLookupResult; at: number }>();

interface OtxGeneralResponse {
  pulse_info?: {
    count?: number;
    pulses?: Array<{ name?: string; adversary_name?: string }>;
  };
  related?: {
    alienvault?: {
      malware_families?: Array<{ fname?: string }>;
      adversary?: string[];
    };
  };
}

async function otxGeneral(endpoint: string, signal?: AbortSignal): Promise<OtxInfo> {
  const res = await fetch(`https://otx.alienvault.com/api/v1/indicators/${endpoint}/general`, {
    headers: { "User-Agent": "DeraakScanner/1.3" },
    signal: lookupSignal(10_000, signal),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = (await res.json()) as OtxGeneralResponse;
  return {
    pulses: json.pulse_info?.count ?? 0,
    pulseNames: (json.pulse_info?.pulses ?? [])
      .map((p) => p.name ?? "")
      .filter(Boolean)
      .slice(0, 3),
    malwareFamilies: (json.related?.alienvault?.malware_families ?? [])
      .map((m) => m.fname ?? "")
      .filter(Boolean)
      .slice(0, 3),
    adversaries: (json.related?.alienvault?.adversary ?? []).slice(0, 2),
  };
}

/** دمج نتائج مؤشرين عند الحاجة لعرض مجمّع */
function mergeOtx(a: OtxInfo, b: OtxInfo): OtxInfo {
  const winner = a.pulses >= b.pulses ? a : b;
  const loser = a.pulses >= b.pulses ? b : a;
  return {
    pulses: Math.max(a.pulses, b.pulses),
    pulseNames: winner.pulseNames.length ? winner.pulseNames : loser.pulseNames,
    malwareFamilies: [...winner.malwareFamilies, ...loser.malwareFamilies].slice(0, 3),
    adversaries: [...winner.adversaries, ...loser.adversaries].slice(0, 2),
  };
}
void mergeOtx; // محفوظة لتقارير مجمعة مستقبلية

export interface OtxLookupResult {
  /** نبضات مؤشر الرابط الكامل — دليل محدد ضد هذا الرابط تحديداً */
  url: OtxInfo | null;
  /** نبضات مؤشر المضيف — قد تعني حملات تستغل اسم الجهة وليس النطاق نفسه */
  host: OtxInfo | null;
  error?: string;
}

export async function otxLookup(
  url: string,
  host: string, signal?: AbortSignal
): Promise<OtxLookupResult> {
  signal?.throwIfAborted();
  const cacheKey = `${host}|${url}`;
  const hit = otxCache.get(cacheKey);
  if (hit && Date.now() - hit.at < OTX_TTL) {
    return hit.result;
  }
  try {
    // مؤشر الرابط الكامل + مؤشر المضيف بالتوازي — كلاهما مجاني بدون مفتاح
    const [uRes, hRes] = await Promise.allSettled([
      otxGeneral(`url/${encodeURIComponent(url)}`, signal),
      otxGeneral(`hostname/${host}`, signal),
    ]);
    signal?.throwIfAborted();
    if (uRes.status === "rejected" && hRes.status === "rejected") {
      throw new Error(uRes.reason instanceof Error ? uRes.reason.message : "فشل الاتصال");
    }
    const result: OtxLookupResult = {
      url: uRes.status === "fulfilled" ? uRes.value : null,
      host: hRes.status === "fulfilled" ? hRes.value : null,
      error:
        uRes.status === "rejected" && hRes.status === "fulfilled"
          ? "مؤشر الرابط تعذر (المضيف نجح)"
          : hRes.status === "rejected" && uRes.status === "fulfilled"
            ? "مؤشر المضيف تعذر (الرابط نجح)"
            : undefined,
    };
    otxCache.set(cacheKey, { result, at: Date.now() });
    return result;
  } catch (e) {
    signal?.throwIfAborted();
    const result: OtxLookupResult = {
      url: null,
      host: null,
      error: e instanceof Error ? e.message : "خطأ",
    };
    otxCache.set(cacheKey, { result, at: Date.now() - OTX_TTL + 60_000 });
    return result;
  }
}

// ---------- Google Safe Browsing (اختياري بمفتاح) ----------
export interface GsbMatch {
  threatType: string;
  platformType: string;
}

export async function gsbLookup(
  url: string, signal?: AbortSignal
): Promise<{ matches: GsbMatch[] | null; available: boolean; error?: string }> {
  signal?.throwIfAborted();
  const key = process.env.GSB_API_KEY;
  if (!key) return { matches: null, available: false };
  try {
    const res = await fetch(`https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${key}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client: { clientId: "deraak", clientVersion: "1.2" },
        threatInfo: {
          threatTypes: ["MALWARE", "SOCIAL_ENGINEERING", "UNWANTED_SOFTWARE", "POTENTIALLY_HARMFUL_APPLICATION"],
          platformTypes: ["ANY_PLATFORM"],
          threatEntryTypes: ["URL"],
          threatEntries: [{ url }],
        },
      }),
      signal: lookupSignal(6000, signal),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { matches?: Array<{ threatType: string; platformType: string }> };
    return { matches: json.matches ?? [], available: true };
  } catch (e) {
    signal?.throwIfAborted();
    return { matches: null, available: true, error: e instanceof Error ? e.message : "خطأ" };
  }
}

// ---------- URLhaus (اختياري بمفتاح) ----------
export async function urlhausLookup(
  url: string, signal?: AbortSignal
): Promise<{ flagged: boolean | null; available: boolean; error?: string }> {
  signal?.throwIfAborted();
  const key = process.env.URLHAUS_API_KEY;
  if (!key) return { flagged: null, available: false };
  try {
    const body = new URLSearchParams({ url });
    const res = await fetch("https://urlhaus-api.abuse.ch/v1/url/", {
      method: "POST",
      headers: { Auth: key },
      body,
      signal: lookupSignal(6000, signal),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { query_status?: string; url_status?: string; threat?: string };
    if (json.query_status === "no_reference") return { flagged: false, available: true };
    if (json.query_status === "ok") return { flagged: json.url_status !== "clean", available: true };
    return { flagged: null, available: true, error: json.query_status };
  } catch (e) {
    signal?.throwIfAborted();
    return { flagged: null, available: true, error: e instanceof Error ? e.message : "خطأ" };
  }
}
