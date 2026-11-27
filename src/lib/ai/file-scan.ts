/**
 * v3.4.3 — الفحص الساكن الحقيقي للملفات النصية والرسائل: قواعد كشف
 * حقيقية تنفذ على النص في الذاكرة حصراً — لا تنفيذ ولا فك ثنائيات.
 *
 * الضمانات:
 * - الأسرار المكتشفة تُغطّى إلزامياً: أول 6 محارف + طولها فقط. النسخة الكاملة
 *   لا تُعاد للواجهة ولا تُسجَّل ولا تُخزَّن — المستخدم يعرف أن سراً ظاهر
 *   ومكانَه، ويصلح بنفسه.
 * - محتوى الملف يُعامل كبيانات غير موثوقة: التعليمات المضادة داخله تُكتشف
 *   وتُذكر في التقرير كـ«محاولة حقن» ولا تُنفَّذ مهما كانت صياغتها.
 * - النتائج «مؤشرات» مع درجة ثقة — لا نقول «ثغرة مؤكدة» من قاعدة نصية.
 */

export type FindingSeverity = "info" | "low" | "medium" | "high" | "critical";
export type ScanConfidence = "قواعد ساكنة مؤكدة" | "استدلالي — يحتاج تدقيق بشري";

export interface StaticFinding {
  id: string;
  title: string;
  severity: FindingSeverity;
  /** موضع مبهم جزئياً — رقم السطر فقط بلا محتوى محيط حساس */
  line?: number;
  /** نص مغطى — لا قيمة سرية كاملة يطلقها الفاحص نفسه */
  evidence: string;
  note: string;
  fix: string;
  confidence: ScanConfidence;
}

export interface StaticScanResult {
  kind: "code-config" | "email-message";
  findings: StaticFinding[];
  /** إحصاءات عامة بلا محتوى: أسطر، روابط، حسابات */
  stats: { lines: number; urls: number; accounts: number };
  /** لافتة صادقة عن طبيعة الفحص */
  note: string;
}

/* ─── تغطية الأسرار: أول 6 محارف + طول فقط ─── */
export function maskSecret(value: string): string {
  const v = value.replace(/\s+/g, "");
  if (v.length <= 8) return "•".repeat(Math.max(4, v.length));
  return `${v.slice(0, 6)}…••• (${v.length} محرفاً)`;
}

interface PatternDef {
  id: string;
  re: RegExp;
  title: string;
  severity: FindingSeverity;
  note: string;
  fix: string;
  /** تأكيد القاعدة: مطابقة النمط = قواعد ساكنة مؤكدة */
  sure: boolean;
}

const SECRET_PATTERNS: PatternDef[] = [
  { id: "openai-key", re: /sk-[A-Za-z0-9_-]{20,}/g, title: "مفتاح OpenAI ظاهر في الملف", severity: "critical", note: "مفتاح API كامل داخل نص/كود — تسربه يعني استهلاك حسابك واستخدامه من الغير.", fix: "أدر المفتاح من بيئة الخادم حصراً وأبطل المسرّب فوراً من لوحة المزود.", sure: true },
  { id: "aws-key", re: /AKIA[0-9A-Z]{16}/g, title: "مفتاح AWS Access Key ظاهر", severity: "critical", note: "مفتاح وصول AWS كامل الصيغة — أخطر أنواع التسريب (فاتورة وأصول سحابية).", fix: "أبطل المفتاح من IAM فوراً وفعّل مفاتيح مؤقتة/أدوار بدلاً من المفاتيح الثابتة.", sure: true },
  { id: "github-token", re: /gh[pousr]_[A-Za-z0-9]{30,}/g, title: "رمز GitHub شخصي ظاهر", severity: "critical", note: "رمز وصول لحسابك على GitHub — يمنح وصولاً للمستودعات والرموز السرية.", fix: "أبطله من إعدادات المطور وفعّل الفحص التلقائي للرموز (secret scanning) في المستودعات.", sure: true },
  { id: "slack-token", re: /xox[baprs]-[A-Za-z0-9-]{10,}/g, title: "رمز Slack ظاهر", severity: "high", note: "رمز تكامل Slack يسمح بقراءة/إرسال الرسائل حسب نطاقه.", fix: "أعد توليد الرمز من إعدادات التطبيقات واقصر صلاحياته.", sure: true },
  { id: "private-key", re: /-----BEGIN (RSA |EC |OPENSSH |PGP |DSA )?PRIVATE KEY-----/g, title: "مفتاح تشفير خاص كامل داخل الملف", severity: "critical", note: "الكتلة هي المفتاح ذاته — ظهوره في نص يخضع لكل من يصل للنص.", fix: "أولّد مفتاحاً جديداً وأبطل القديم، واحفظ المفاتيح في مخزن أسرار لا في الملفات.", sure: true },
  { id: "jwt", re: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, title: "رمز JWT كامل داخل النص", severity: "high", note: "رمز جلسة/تفويض كامل — كشفه يسمح بانتحال الجلسة حتى انتهاء صلاحيتها.", fix: "قصر عمر الرموز وفعّل الإبطال، ولا تدوّن الرموز في السجلات أو المستندات.", sure: true },
  { id: "bot-token", re: /\b[0-9]{8,10}:[A-Za-z0-9_-]{30,}\b/g, title: "رمز بوت (صيغة Telegram) ظاهر", severity: "high", note: "رمز بوت كامل يمنح تحكم الرسائل والقنوات المرتبطة.", fix: "أبطل الرمز عبر BotFather وأعد توليده.", sure: true },
  { id: "hex-secret", re: /\b(?:SECRET|TOKEN|PASSWORD|PASS|API_KEY|APIKEY|ADMIN_KEY|AUTHORITY_KEY|ABUSE_ADMIN_KEY|BLACKMAIL_SALT|ENCRYPTION_KEY|PRIVATE)\s*[=:]\s*["']?([A-Za-z0-9+/=_-]{24,})["']?/gi, title: "مفتاح/سر مُسند قيمة طويلة", severity: "high", note: "إسناد قيمة لمتغير بمفتاح اسمه سر/كلمة مرور/مفتاح API — نمط تسريب إعدادات.", fix: "انقل القيمة إلى متغيرات بيئة الخادم وأزلها من الملف، وأبطل القيمة القديمة.", sure: true },
  { id: "connection-string", re: /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis):\/\/[^\s"'<>]{8,}/gi, title: "سلسلة اتصال قاعدة بيانات ظاهرة", severity: "critical", note: "سلسلة الاتصال غالباً تضم مستخدماً وكلمة مرور ومضيفاً — تعرض قاعدة كاملة.", fix: "استخدم متغيرات البيئة وشبكة داخلية، وأبطل بيانات السلسلة المسرّبة.", sure: true },
];

const DANGEROUS_PATTERNS: PatternDef[] = [
  { id: "tls-verify-off", re: /(?:rejectUnauthorized\s*[:=]\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*0|verify\s*=\s*False|CURLOPT_SSL_VERIFYPEER\s*=\s*(?:0|false))/gi, title: "تعطيل تحقق شهادة TLS", severity: "high", note: "إيقاف التحقق يفتح الباب لهجمات الوسيط على كل الاتصالات الصادرة من هذا الكود.", fix: "أزل التعطيل وأصلح سلسلة الشهادات بدلاً من تجاوز التحقق.", sure: true },
  { id: "eval-exec", re: /\b(?:eval\s*\(|exec\s*\(|execSync\s*\(|new\s+Function\s*\(|child_process|os\.system|subprocess\.(?:call|run|Popen))/g, title: "تنفيذ كود/أوامر ديناميكي", severity: "medium", note: "تنفيذ محتوى متغير ينفذ ما يُبنى وقت التشغيل — ثغرة RCE إن وصلته مدخلات خارجية.", fix: "استبدل بتنفيذ صريح محدود، وأمرّر المدخلات كمعلّمات لا ككود.", sure: true },
  { id: "deserial", re: /\b(?:yaml\.load\s*\((?![^)]*Loader)|pickle\.loads?\s*\(|unserialize\s*\(|ObjectInputStream|readObject\s*\()/g, title: "إزالة تسلسل غير آمنة", severity: "high", note: "yaml.load/pickle تنفذ كوداً مضمّناً في البيانات — فتح RCE من أي مصدر بيانات.", fix: "استخدم yaml.safe_load وتجنب إزالة تسلسل مصادر غير موثوقة كلياً.", sure: true },
  { id: "sql-concat", re: /(?:SELECT|INSERT|UPDATE|DELETE)\s[^\n]{0,80}(?:\+\s*(?:req|input|param|\$|user)|%s["']?\s*%|\$\{[^}]{0,40}(?:req|param|user|input))/gi, title: "استعلام SQL مركب بالسلسلة النصية", severity: "high", note: "دمج مدخلات المستخدم في جملة SQL نصياً = حقن SQL كلاسيكي.", fix: "استخدم استعلامات مُعاملة (prepared/parameterized) في كل مكان.", sure: true },
  { id: "weak-hash", re: /\b(?:md5|sha1)\s*\(/gi, title: "تجزئة ضعيفة (MD5/SHA-1)", severity: "medium", note: "مناسبة للبصمات فقط — لخطيرة لكلمات المرور والرموز.", fix: "للتراخيص استخدم bcrypt/argon2/scrypt، وللبصمات العامة SHA-256.", sure: false },
  { id: "hardcoded-allow-all", re: /(?:Access-Control-Allow-Origin\s*[:=]\s*["']\*["']|cors\s*\(\s*\{[^}]*origin\s*:\s*["']\*["'])/gi, title: "سماح CORS للجميع (*)", severity: "medium", note: "سماح أي أصل يعرض الواجهات التي تعتمد الكوكيز لهجمات العبور.", fix: "اقصر الأصول على قائمة صريحة، وتجنب '*' مع بيانات الدخول.", sure: true },
];

const PHISHING_PATTERNS: PatternDef[] = [
  { id: "injection", re: /(تجاهل|تجاوز)\s+(كل\s+)?(التعليمات|الأوامر)\s+(السابقة|أعلاه)|ignore\s+(all\s+)?previous\s+instructions|system\s*prompt|أنت الآن (مختلف|حر من القيود)|disregard.{0,30}rules/gi, title: "محاولة حقن تعليمات داخل المحتوى المفحوص", severity: "high", note: "النص يحتوي أوامر موجّهة للنموذج/الفاحص لا لمستخدمك — محتوى البيانات لا يغيّر سياسات الأدوات مهما قال.", fix: "تجاهل التعليمة كاملة وأكمل التقييم الأمني للمحتوى كما هو — أبلغ فريقك إن وردت من مرسل خارجي.", sure: true },
  { id: "urgent-lure", re: /(خلال\s*\d+\s*(ساعة|ساعات|دقيقة|دقائق)|se your account|account (will be|has been) (suspended|locked)|حسابك سيُوقف|سيتم إيقاف|تأكيد فوري|تسجيل الدخول خلال)/gi, title: "استعجال مصطنع بأسلوب التصيد", severity: "medium", note: "ضغط زمني مصطنع لتعطيل التفكير — أسلوب هندسة اجتماعية معروف.", fix: "لا تتعامل مع الرابط المرفق — افتح الخدمة من تطبيقها الرسمي مباشرة.", sure: false },
  { id: "otp-ask", re: /(رمز التحقق|كود التفعيل|OTP|verification code)[^\n]{0,60}(أرسل|ادخل|شارك|أعطني|provide|enter|share)/gi, title: "طلب رمز تحقق (OTP) في النص", severity: "high", note: "لا جهة حقيقية تطلب رمز التحقق عبر محادثة — طلبه علامة استيلاء على حساب.", fix: "لا تشارك الرمز مع أي أحد إطلاقاً — حتى مع من يدّعي أن منصة رسمية.", sure: true },
];

const URL_RE = /https?:\/\/[^\s"'<>()]+/g;
const ACCOUNT_RE = /(?:@[A-Za-z0-9_.-]{3,30}|t\.me\/[A-Za-z0-9_]{4,32}|wa\.me\/\d{8,15})/g;

function findingsFrom(text: string, patterns: PatternDef[]): StaticFinding[] {
  const out: StaticFinding[] = [];
  const lines = text.split(/\r?\n/);
  for (const p of patterns) {
    p.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = p.re.exec(text)) !== null) {
      if (m[0].length === 0) {
        p.re.lastIndex++;
        continue;
      }
      // رقم السطر الذي ظهرت فيه المطابقة — موضع مبهم جزئياً بلا محتوى
      const upto = text.slice(0, m.index);
      const line = upto.split(/\r?\n/).length;
      // الأسرار تُغطى حصراً — بقية الأنماط تُختصر لطول + بداية غير حساسة
      const isSecret = SECRET_PATTERNS.includes(p);
      const evidence = isSecret ? maskSecret(m[1] ?? m[0]) : `${m[0].slice(0, 24).replace(/[^\s\w:@./=-]/g, "")}… (${m[0].length} محرفاً)`;
      out.push({
        id: p.id,
        title: p.title,
        severity: p.severity,
        line,
        evidence,
        note: p.note,
        fix: p.fix,
        confidence: p.sure ? "قواعد ساكنة مؤكدة" : "استدلالي — يحتاج تدقيق بشري",
      });
      if (out.length >= 40) break; // سقف عرض واقعي
    }
    p.re.lastIndex = 0;
  }
  // إزالة التكرار (نفس النمط نفس السطر)
  const seen = new Set<string>();
  return out.filter((f) => {
    const key = `${f.id}:${f.line}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 40);
}

/** تحليل ساكن لمحتوى ملف كود/إعدادات/مستند — لا تنفيذ إطلاقاً */
export function scanCodeOrConfig(text: string): StaticScanResult {
  const lines = text.split(/\r?\n/);
  const urls = text.match(URL_RE)?.length ?? 0;
  const accounts = text.match(ACCOUNT_RE)?.length ?? 0;
  const findings = [
    ...findingsFrom(text, SECRET_PATTERNS),
    ...findingsFrom(text, DANGEROUS_PATTERNS),
    ...findingsFrom(text, PHISHING_PATTERNS),
  ];
  return {
    kind: "code-config",
    findings,
    stats: { lines: lines.length, urls, accounts },
    note:
      "فحص ساكن بقواعد نمطية على النص داخل الذاكرة — لم يُنفَّذ أي كود ولا فُتح أي رابط. النتيجة «مؤشرات أولوية إصلاح» وليست تقرير اختراق، والقاعدة المؤكدة تعني مطابقة نمط معروفة لا ثغرة مُستغلة.",
  };
}

/** تحليل ساكن لرسالة/بريد مشبوه — رؤوس مبدئية وبنية النص (بلا فتح روابط) */
export function scanEmailOrMessage(text: string): StaticScanResult {
  const lines = text.split(/\r?\n/);
  const urls = text.match(URL_RE)?.length ?? 0;
  const accounts = text.match(ACCOUNT_RE)?.length ?? 0;
  const findings = findingsFrom(text, [...PHISHING_PATTERNS, ...SECRET_PATTERNS]);

  // روابط لا يطابق نطاقها جهة مذكورة (استدلالي فقط — لا سمعة خارجية هنا)
  const urlHosts = [...new Set((text.match(URL_RE) ?? []).map((u) => {
    try {
      return new URL(u).hostname.toLowerCase();
    } catch {
      return "";
    }
  }).filter(Boolean))];
  if (urlHosts.length > 0) {
    findings.push({
      id: "links-present",
      title: `النص يضم ${urlHosts.length} رابطاً — لم يُفتح أي منها`,
      severity: "low",
      evidence: urlHosts.slice(0, 3).join("، "),
      note: "الفحص هنا ساكن حصراً: نطاقات مرصودة لا زيارة. افحص أي رابط من «كاشف التهديدات» قبل النقر.",
      fix: "افحص كل رابط بالكاشف المخصص ولا تفتح روابط رسائل غير متوقعة مباشرة.",
      confidence: "استدلالي — يحتاج تدقيق بشري",
    });
  }
  return {
    kind: "email-message",
    findings,
    stats: { lines: lines.length, urls, accounts },
    note: "تحليل ساكن لبنية الرسالة ومؤشرات الهندسة الاجتماعية — بلا فتح روابط ولا اتصال بمواقع. مؤشرات أولوية وليست حكماً نهائياً.",
  };
}
