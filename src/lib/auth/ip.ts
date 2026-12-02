import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import ipaddr from "ipaddr.js";
import { db } from "@/lib/db";

/**
 * معالجة عناوين IP — الخصوصية أولاً:
 * - يُسجَّل IP فقط حيث يلزم للأمن والتحقيق في الإساءة، مع إشعار واضح في السياسة.
 * - لا يُخزَّن نص IP إطلاقاً: بصمة HMAC للربط بين الأحداث + نسخة مشفرة AES-256-GCM
 *   للتحقيق الموثق فقط (كشف بعلم إداري يُسجَّل في سجل التدقيق).
 * - الثقة في X-Forwarded-For مشروطة بإحدى وسيلتين (وثق في docs/AUTH-SETUP.md):
 *   1) TRUSTED_PROXY_COUNT: عدد الوكلاء المعروف أمامنا (الافتراضي 0 = لا ثقة بأي ترويسة).
 *   2) TRUSTED_PROXIES: قائمة CIDR للوكلاء الموثوقين — يمشي السلسلة من اليمين
 *      لليسار متجاوزاً كل عنوان داخل نطاقات الموثوق، وأول عنوان خارجها هو العميل
 *      (خوارزمية proxy-addr القياسية، بتحليل موثوق عبر ipaddr.js بدل regex).
 * - كل عنوان مرشّح يُحلَّل عبر ipaddr.js: المدخل التالف/المزروع يُرفض، والعناوين
 *   المعيارية تُطبَّع (IPv4-mapped مثل ::ffff:41.2.3.4 تُفك إلى 41.2.3.4).
 * - IP إشارة ضعيفة واحدة: شبكات مشتركة وNAT ومزودي الجوال وVPN طبيعية —
 *   لا يُستخدم وحده كقرار إدانة أو حظر (انظر تقييم إشارات الإساءة).
 */

// ===== تحليل وتطبيع — عبر ipaddr.js حصراً =====

type IpAddr = ReturnType<typeof ipaddr.process>;

/** تحليل صارم: صيغة غير صالحة → null؛ ::ffff:a.b.c.d تُطبَّع إلى IPv4 */
function parseIp(candidate: string): IpAddr | null {
  try {
    if (!ipaddr.isValid(candidate)) return null;
    return ipaddr.process(candidate.trim());
  } catch {
    return null;
  }
}

/** تحليل + تطبيع — المدخل غير الصالح يعود unknown ولا يدخل أي سجل */
function normalizeIp(candidate: string): string {
  const addr = parseIp(candidate);
  return addr ? addr.toString() : "unknown";
}

/** هل العنوان داخل نطاق CIDR؟ — نفس نوع العائلة شرط، وCIDR التالف يُتجاهل بأمان */
function inCidr(addr: IpAddr, cidr: string): boolean {
  try {
    const [network, bits] = ipaddr.parseCIDR(cidr);
    return addr.kind() === network.kind() && addr.match([network, bits]);
  } catch {
    return false;
  }
}

/** تحقق عام من عنوان مُدخل خارجياً (نموذج إداري مثلاً) — يرجع الصيغة المطيّرة أو null */
export function validIpOrNull(raw: string): string | null {
  const addr = parseIp(raw);
  return addr ? addr.toString() : null;
}

/**
 * العنوان الموثوق للطلب:
 * - TRUSTED_PROXIES (CIDR) إن عُرّفت: مسح من اليمين، تجاوز الوكلاء الموثوقين،
 *   وأول عنوان خارج النطاقات الموثوقة هو العميل؛ ترويسة تالفة تُبطئ الكل (رفض).
 * - وإلا TRUSTED_PROXY_COUNT (عدّاد) بالسلوك القائم منذ v3.3.
 * - بلا أي وسيلة موثوقة نعود «unknown» ولا نثق بأي ترويسة إطلاقاً.
 */
export function clientIpFrom(req: Request | Headers): string {
  // يقبل Request الكامل (route handlers) أو Headers مجردة — Server Actions تقرأ
  // الترويسات عبر headers() من next/headers فتمررها مباشرة بلا كائن Request.
  const reqHeaders = req instanceof Headers ? req : req.headers;
  // Explicit Railway-edge-only trust. Railway overwrites X-Real-IP at its
  // public HTTP edge; this mode is ONLY safe while this environment contains
  // trusted services and no bypassing TCP ingress. Keep off by default.
  if (process.env.TRUST_RAILWAY_EDGE_IP === "1" && process.env.RAILWAY_ENVIRONMENT_ID) {
    const edgeIp = reqHeaders.get("x-real-ip");
    return edgeIp ? normalizeIp(edgeIp.trim()) : "unknown";
  }
  const xff = reqHeaders.get("x-forwarded-for");
  const cidrList = (process.env.TRUSTED_PROXIES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (cidrList.length === 0) {
    const count = Math.max(0, Math.floor(Number(process.env.TRUSTED_PROXY_COUNT ?? "0")));
    if (count === 0 || !xff) return "unknown";
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    // XFF = [العميل, وكيل داخلي...] — مع count وكلاء موثوقين العميل عند len-count
    const idx = parts.length - count;
    if (idx < 0) return "unknown";
    return normalizeIp(parts[idx]);
  }

  // وضع CIDR — الموثوقية مشروطة بأن يكون الوكيل فعلاً داخل نطاقاتنا المعرفة
  if (!xff) return "unknown";
  const parts = xff
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const addr = parseIp(parts[i]);
    if (!addr) return "unknown"; // إدخال مزروع/تالف في السلسلة — لا ثقة بأي منها
    if (!cidrList.some((cidr) => inCidr(addr, cidr))) {
      return addr.toString(); // أول عنوان خارج الوكلاء الموثوقين = العميل
    }
  }
  // كل السلسلة وكلاء موثوقون — العميل الحقيقي هو اتصال peer لا يراه route handler
  return "unknown";
}

/**
 * getIP — الاسم والعقد القادمان من طلب المستخدم: Request أو Headers → عنوان العميل الموثوق.
 * تقبل Request الكامل أو ترويسات مجردة (Server Action: getIP(await headers()) من next/headers).
 * تُفوِّض حصراً إلى clientIpFrom (خوارزمية proxy-addr المدققة منذ v3.3.1 + وحدات 26/26).
 * النسخة الحرفية القادمة من الدليل لم تُعتمد تنفيذاً لوجود ثغرات مثبتة تنفيذياً في
 * scripts/ip-naive-demo.ts: ثقة بأقصى يسار XFF تسمح بالانتحال، وipaddr.parse يرمي
 * استثناءً على المدخل التالف فيسقط المسار 500، وfallback 127.0.0.1 يُسند الطلبات
 * المجهولة لlocalhost زوراً — عندها نستخدم unknown الصادق.
 * الإعادة نص مطيَّر — واجهة المشروع الموحدة لكل مستهلكات البصمة/التشفير/القناع/الحظر.
 */
export const getIP = clientIpFrom;

// ===== أسرار الخادم — كسول من ServerSecret مع تجاوز من البيئة =====

const secrets = new Map<string, Buffer>();

export async function getSecret(key: string, envVar: string, bytes: number): Promise<Buffer> {
  const cached = secrets.get(key);
  if (cached) return cached;
  const fromEnv = process.env[envVar];
  if (fromEnv) {
    const buf = Buffer.from(fromEnv, "hex");
    if (buf.length >= 32) {
      secrets.set(key, buf.subarray(0, 32));
      return secrets.get(key)!;
    }
  }
  const row = await db.serverSecret.findUnique({ where: { key } });
  if (row) {
    const buf = Buffer.from(row.value, "hex");
    secrets.set(key, buf);
    return buf;
  }
  const value = randomBytes(bytes).toString("hex");
  const stored = await db.serverSecret.upsert({ where: { key }, update: {}, create: { key, value } });
  const buf = Buffer.from(stored.value, "hex");
  secrets.set(key, buf);
  return buf;
}

/** بصمة HMAC لعنوان IP — للربط الإحصائي بين الأحداث دون تخزين العنوان */
export async function ipHash(ip: string): Promise<string | null> {
  if (!ip || ip === "unknown") return null;
  const secret = await getSecret("ip-hash-secret", "IP_HASH_SECRET", 32);
  return createHmac("sha256", secret).update(`ip:${ip}`).digest("hex");
}

/** تشفير AES-256-GCM للعنوان — يُفكّ فقط في مسار الكشف المُدقَّق */
export async function encryptIp(ip: string): Promise<string | null> {
  if (!ip || ip === "unknown") return null;
  const key = await getSecret("ip-encryption-key", "IP_ENCRYPTION_KEY", 32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(ip, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
}

/** فك التشفير — يُستدعى حصراً من مسار كشف IP الإداري المُدقَّق */
export async function decryptIp(blob: string): Promise<string | null> {
  try {
    const raw = Buffer.from(blob, "base64");
    const key = await getSecret("ip-encryption-key", "IP_ENCRYPTION_KEY", 32);
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** قناع عرض افتراضي في كل اللوحات — لا IP خام في أي واجهة (حتى الشاذ يُقنَّع ولا يُعرض) */
export function maskIp(ip: string | null): string {
  if (!ip || ip === "unknown") return "غير معروف";
  const addr = parseIp(ip);
  if (!addr) return "غير معروف";
  if (addr.kind() === "ipv4") {
    // IPv4: أول مُكوّنين فقط — التطبيع يعالج ::ffff:a.b.c.d قبل القناع
    const [a, b] = addr.toString().split(".");
    return `${a}.${b}.•.•`;
  }
  // IPv6: نعرض البادئة الأولى /64 تقريبياً (أول 3 مجموعات من الصيغة المطيّرة)
  const groups = addr.toString().split(":").slice(0, 3);
  return `${groups.join(":")}::/64`;
}
