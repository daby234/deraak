#!/usr/bin/env bun
/**
 * مصفوفة اختبار قبول v3.4.6 — خصوصية الرسائل + موافقة AI الخارجية + تشفير
 * الأدلة + حظر IP والعدالة + الحدود المشتركة + بوابة الفحص النشط.
 * تشغيل: bun scripts/v346-tests.ts [base-url]
 * - بلا وسيط: وحدات نقية (تنقية، تشفير، توقيعات ملفات، بوابة الفحص النشط).
 * - مع وسيط: بذر اصطناعي (v344-seed، مقفل على scratch) ثم المصفوفة الحية كاملة.
 * بيانات اصطناعية حصراً — لا ضحايا ولا عناوين حقيقية ولا أسرار في أي مخرجات.
 */
import { spawnSync, spawn } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { redactForStorage, checkLogRetentionDays, hostOnlyOf, maskedPhoneOf } from "@/lib/checks/redact";
import { encryptEvidence, decryptEvidence, evidenceKeyRing, mimeSignatureMismatch, sniffEvidence, evidenceFingerprint } from "@/lib/blackmail/evidence-crypto";
import { sha256Hex } from "@/lib/blackmail/crypto";
import { isLabActiveScanEnabled } from "@/lib/ai/ssrf";
import { banIp } from "@/lib/auth/ipban";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra?: string): void {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

/* ═══ 1) وحدات: تنقية سجل الفحوصات ═══ */
console.log("\n— وحدية: تنقية CheckLog — لا محتوى خام —");
{
  const msg = "رسالة ابتزاز من سمير الهاشمي: ادفع أو سأرسل صورك لعائلتك 0501234567";
  const r = redactForStorage("message", msg);
  check("الرسالة: لا أي جزء من النص الخام يبقى", !r.value.includes("سمير") && !r.value.includes("ادفع") && !r.value.includes("0501234567"));
  check("الرسالة: وصف عام + خلاصة بنائية JSON", r.value.includes("محلياً") && r.summary !== null && (r.summary as string).includes('"chars"'));
  check("الرسالة: الخلاصة تحصي الروابط والأرقام بلا محتوى", (r.summary as string).includes('"urls":0'));

  const url = "https://bank-login.example.com/session?token=SECRET123&uid=42";
  const ru = redactForStorage("url", url);
  check("الرابط: المضيف حصراً — لا مسار ولا رموز", ru.value === "bank-login.example.com" && !ru.value.includes("SECRET") && !ru.value.includes("session"));

  const ph = "+966501234567";
  const rp = redactForStorage("phone", ph);
  check("الرقم: مقنّع بآخر 4 أرقام فقط", rp.value === "••••••4567");
  check("استخراج المضيف يتعامل مع بلا scheme", hostOnlyOf("evil.example.com/x?y=1") === "evil.example.com");
  check("قناع الرقم يقبل الصيغ المحلية", maskedPhoneOf("0501234567") === "••••••4567");
  const days = checkLogRetentionDays({ CHECKLOG_RETENTION_DAYS: "500" } as unknown as NodeJS.ProcessEnv);
  check("الاحتفاظ سقفه 365 يوماً", days === 365);
  check("الاحتفاظ الافتراضي 30 يوماً", checkLogRetentionDays({} as NodeJS.ProcessEnv) === 30);
}

/* ═══ 2) وحدات: تشفير الأدلة AES-256-GCM ═══ */
console.log("\n— وحدية: تشفير الأدلة — GCM أصيل وتلاعب يُكشف —");
{
  const key = randomBytes(32).toString("hex");
  const prevKey = randomBytes(32).toString("hex");
  const ring = evidenceKeyRing({
    EVIDENCE_ENCRYPTION_KEY: key,
    EVIDENCE_ENCRYPTION_KEY_VERSION: "2",
    EVIDENCE_ENCRYPTION_KEY_PREVIOUS: prevKey,
    EVIDENCE_ENCRYPTION_KEY_PREVIOUS_VERSION: "1",
  } as unknown as NodeJS.ProcessEnv);
  const secret = Buffer.from("محتوى دليل الضحية الاصطناعي — لا يُشحن أبداً", "utf8");
  const { blob, encVersion } = encryptEvidence(secret, ring);
  check("النسخة المحفوظة = نسخة المفتاح الحالي", encVersion === 2);
  check("الب blob لا يحوي أي بايت من النص الخام", !blob.subarray(12).toString("utf8").includes("دليل"));
  check("فك التشفير يعيد البايتات نفسها", decryptEvidence(blob, encVersion, ring).equals(secret));
  check("بصمة المادة ثابتة عبر الدورة", evidenceFingerprint(decryptEvidence(blob, encVersion, ring)) === evidenceFingerprint(secret));

  const wrongRing = evidenceKeyRing({ EVIDENCE_ENCRYPTION_KEY: randomBytes(32).toString("hex") } as unknown as NodeJS.ProcessEnv);
  let wrongKeyFailed = false;
  try { decryptEvidence(blob, encVersion, wrongRing); } catch { wrongKeyFailed = true; }
  check("مفتاح خاطئ → فشل GCM (authTag)", wrongKeyFailed);

  const tampered = Buffer.from(blob);
  tampered[20] ^= 0xff;
  let tamperFailed = false;
  try { decryptEvidence(tampered, encVersion, ring); } catch { tamperFailed = true; }
  check("بايت مشوّه → فشل التحقق الأصلي", tamperFailed);

  let truncFailed = false;
  try { decryptEvidence(blob.subarray(0, 10), encVersion, ring); } catch { truncFailed = true; }
  check("blob مقطوع → رفض", truncFailed);

  // صف قديم شُفّر بنسخة سابقة — الحلقة تجربه بعد الحالية
  const legacyBlob = encryptEvidence(secret, { current: { version: 1, key: Buffer.from(prevKey, "hex") }, previous: null }).blob;
  check("صف بنسخة مفتاح سابقة يُفك من الحلقة نفسها", decryptEvidence(legacyBlob, 1, ring).equals(secret));

  // بلا مفتاح في البيئة ولا ملف النشر (مسار غير موجود للعزل) → حلقة فارغة
  const emptyRing = evidenceKeyRing({} as unknown as NodeJS.ProcessEnv, "/nonexistent/deploy.env");
  check("بلا مفتاح مُجهز → الحلقة فارغة (رفع مغلقاً)", emptyRing.current === null);
  let noKeyFailed = false;
  try { encryptEvidence(secret, emptyRing); } catch { noKeyFailed = true; }
  check("التشفير بلا مفتاح → فشل مغلق", noKeyFailed);
}

/* ═══ 3) وحدات: التوقيع الحقيقي للملفات — MIME وحده ادعاء ═══ */
console.log("\n— وحدية: magic bytes ضد انتحال النوع —");
{
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  const PDF = Buffer.from("%PDF-1.4 fake", "latin1");
  const EXE = Buffer.from([0x4d, 0x5a, 0x90, 0x00]);
  check("PNG صحيح يُعرف", sniffEvidence(PNG) === "png");
  check("JPEG يُعرف", sniffEvidence(JPEG) === "jpeg");
  check("PDF يُعرف", sniffEvidence(PDF) === "pdf");
  check("MZ (تنفيذي) → غير معروف = مرفوض", sniffEvidence(EXE) === "unknown");
  check("PNG مُعلن image/png → متوافق", mimeSignatureMismatch("image/png", "png") === null);
  check("محتوى PNG مُعلن application/pdf → رفض", (mimeSignatureMismatch("application/pdf", "png") ?? "").includes("انتحال"));
  check("محتوى تنفيذي بأي ادعاء → رفض", mimeSignatureMismatch("image/png", "unknown") !== null);
  check("PDF صحيح → متوافق", mimeSignatureMismatch("application/pdf", "pdf") === null);
  check("zip مُعلن docx → متوافق", mimeSignatureMismatch("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "zip") === null);
}

/* ═══ 4) وحدات: بوابة الفحص النشط ═══ */
console.log("\n— وحدية: بوابة الفحص النشط الصادر —");
{
  const orig = process.env.LAB_ACTIVE_SCAN;
  delete process.env.LAB_ACTIVE_SCAN;
  check("الافتراضي: الفحص النشط معطل", isLabActiveScanEnabled() === false);
  process.env.LAB_ACTIVE_SCAN = "1";
  check("LAB_ACTIVE_SCAN=1 يفعّله صراحةً", isLabActiveScanEnabled() === true);
  if (orig === undefined) delete process.env.LAB_ACTIVE_SCAN; else process.env.LAB_ACTIVE_SCAN = orig;
}

/* ═══ 5) المصفوفة الحية ═══ */
const BASE = process.argv[2];
if (BASE) {
  if (!/scratch/i.test(process.env.DATABASE_URL ?? "")) {
    console.error("❌ المصفوفة الحية على قاعدة scratch حصراً — اضبط DATABASE_URL");
    process.exit(1);
  }
  console.log(`\n— حي: الخصوصية والتشفير والحظر والحدود على ${BASE} —`);

  const seed = spawnSync("bun", ["scripts/v344-seed.ts"], { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
  const seedOut = seed.stdout.toString().trim().split("\n").filter((l) => l.trim().startsWith("{"))[0] ?? "";
  let S: { ownerPassword: string; modToken: string; ids: { alice: string; bob: string } };
  try { S = JSON.parse(seedOut); } catch {
    console.log("  ✗ البذر فشل — توقف");
    process.exit(1);
  }

  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE, ...headers },
      body: JSON.stringify(body),
    });
  const get = async (path: string, headers: Record<string, string> = {}) =>
    fetch(`${BASE}${path}`, { headers });
  const ownerHeaders = () => ({ Cookie: ownerCookie, "X-Forwarded-For": "127.0.0.1" });
  let ownerCookie = "";
  const CID_A = `v346a${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const CID_B = `v346b${randomUUID().replace(/-/g, "").slice(0, 12)}`;

  {
    const r = await post("/api/owner/auth", { password: S.ownerPassword }, { "X-Forwarded-For": "127.0.0.1" });
    const cookies = r.headers.getSetCookie?.() ?? [];
    ownerCookie = cookies.map((c) => c.split(";")[0]).join("; ");
    check("جلسة المالك الاختباري جاهزة", r.status === 200 && ownerCookie.length > 10);
  }

  // ═── 5.1 خصوصية الرسائل حية ═──
  {
    const sensitive = "ابتزاز من سمير الهاشمي 0501234567 — ادفع الآن أو تنشر صورك";
    const r1 = await post("/api/check", { kind: "message", value: sensitive, clientId: CID_A });
    check("فحص رسالة حساسة → 200", r1.status === 200);
    const row = await db.checkLog.findFirst({ where: { clientId: CID_A }, orderBy: { createdAt: "desc" } });
    check("قاعدة البيانات: لا أي جزء من الرسالة الخام", !!row && !row.value.includes("سمير") && !row.value.includes("0501234567") && !row.value.includes("ادفع"));
    check("قاعدة البيانات: خلاصة بنائية آمنة محفوظة", !!row?.summary && row.summary.includes('"chars"'));
    check("قاعدة البيانات: انتهاء احتفاظ مضبوط", !!row?.expiresAt && row.expiresAt.getTime() > Date.now());

    const r2 = await post("/api/check", { kind: "url", value: "https://phish.example.com/login?token=SECRET", clientId: CID_A });
    const rowU = await db.checkLog.findFirst({ where: { clientId: CID_A, kind: "url" }, orderBy: { createdAt: "desc" } });
    check("الرابط: المضيف حصراً في القاعدة — لا token ولا مسار", !!rowU && rowU.value === "phish.example.com");

    const r3 = await post("/api/check", { kind: "phone", value: "0509876543", clientId: CID_A });
    const rowP = await db.checkLog.findFirst({ where: { clientId: CID_A, kind: "phone" }, orderBy: { createdAt: "desc" } });
    check("الرقم: مقنّع في القاعدة", !!rowP && rowP.value === "••••••6543");

    const list = await (await get(`/api/checks?cid=${CID_A}`)).json() as { checks: Array<{ value: string; kind: string }>; storage?: string };
    check("سجل صاحب المعرّف يعود منقّياً", list.checks.every((c) => !c.value.includes("سمير")) && list.storage === "server-redacted");
    const other = await (await get(`/api/checks?cid=${CID_B}`)).json() as { checks: unknown[] };
    check("معرّف آخر لا يرى فحوصات غيره (عزل)", other.checks.length === 0);
  }

  // ═── 5.2 موافقة AI الخارجية حية — بوابة قابلة للقياس بمقاييس المصدر ═──
  {
    const snap1 = await (await get("/api/owner/ai-monitor", ownerHeaders())).json() as { metrics?: { rejects?: Record<string, number>; kinds?: Array<{ kind: string; ai: number }> } };
    const before = snap1.metrics?.rejects?.["consent-local"] ?? 0;
    const beforeFail = snap1.metrics?.rejects?.["external-failed"] ?? 0;

    const routes: Array<[string, Record<string, unknown>]> = [
      ["/api/ai/detect", { kind: "message", content: "رسالة اختبار اصطناعية لفحص التهديد" }],
      ["/api/ai/assess", { description: "وصف حالة اختبار اصطناعية طويل بما يكفي للتقييم" }],
      ["/api/ai/guide", { situation: "أحصل على رسائل مهددة اختبار على منصة اجتماعية" }],
      ["/api/ai/analysis", { target: "نظام اختبار: موقع ويب صغير بخادم واحد وقاعدة بيانات" }],
      ["/api/ai/incident-plan", { incidentType: "تسريب بيانات اختباري" }],
      ["/api/ai/threat-intel", { threatName: "فishing اختباري" }],
    ];
    let allLocal = true;
    for (const [path, body] of routes) {
      const r = await post(path, body);
      const d = await r.json();
      if (r.status !== 200 || d.privacyLocal !== true || d.mode !== "local") {
        allLocal = false;
        console.log(`    (${path} → ${r.status} privacyLocal=${d.privacyLocal} mode=${d.mode})`);
      }
    }
    check("المسارات الستة بلا موافقة → محلي حصراً بوسم privacyLocal ظاهر", allLocal);
    const snap2 = await (await get("/api/owner/ai-monitor", ownerHeaders())).json() as { metrics?: { rejects?: Record<string, number> } };
    const after = snap2.metrics?.rejects?.["consent-local"] ?? 0;
    const afterFail = snap2.metrics?.rejects?.["external-failed"] ?? 0;
    check("مقاييس المصدر: بوابة consent-local أطلقت 6 مرات (بلا أي محاولة خارجية)", after - before >= 6, `Δ=${after - before}`);
    check("مقاييس المصدر: صفر محاولات خارجية دون موافقة", afterFail === beforeFail);

    // بموافقة صريحة: مسار المحاولة الخارجية يدخل فعلاً (مفاتيح غائبة في sandbox
    // → فشل صادق موثق بمقياس external-failed — لا ادعاء نجاح AI)
    const rg = await post("/api/ai/guide", { situation: "حالة اختبار بموافقة صريحة على المعالجة الخارجية", consent: true });
    const dg = await rg.json();
    check("بموافقة: الرد صادق (mode معلن، بلا ادعاء AI ناجح)", rg.status === 200 && (dg.mode === "local" || dg.mode === "ai"));
    const snap3 = await (await get("/api/owner/ai-monitor", ownerHeaders())).json() as { metrics?: { rejects?: Record<string, number>; kinds?: Array<{ kind: string; ai: number }> } };
    const afterFail2 = snap3.metrics?.rejects?.["external-failed"] ?? 0;
    const guideAiBefore = snap1.metrics?.kinds?.find((k) => k.kind === "guide")?.ai ?? 0;
    const guideAiAfter = snap3.metrics?.kinds?.find((k) => k.kind === "guide")?.ai ?? 0;
    const engaged = guideAiAfter > guideAiBefore || afterFail2 > afterFail;
    check("بموافقة: مسار المعالجة الخارجية دخل فعلاً (نداء ناجح موثق أو فشل صادق موثق)", engaged,
      `aiΔ=${guideAiAfter - guideAiBefore} failΔ=${afterFail2 - afterFail}`);
  }

  // ═── 5.3 تشفير الأدلة حية — دورة كاملة + تلاعب + هجرة ═──
  let evidenceId = "";
  const VAULT_KEY = randomBytes(32).toString("hex"); // صيغة الخزانة: 64 hex حصراً
  const PNG_1x1 = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );
  {
    const form = new FormData();
    form.append("category", "صورة");
    form.append("note", "دليل اختبار اصطناعي v346");
    form.append("file", new Blob([PNG_1x1], { type: "image/png" }), "synthetic-evidence.png");
    const up = await fetch(`${BASE}/api/blackmail/evidence`, {
      method: "POST",
      headers: { "x-vault-key": VAULT_KEY, "X-Forwarded-For": "192.0.2.88" },
      body: form,
    });
    check("رفع دليل PNG اصطناعي → 201", up.status === 201, `got ${up.status}`);
    const d = await up.json();
    evidenceId = d.item?.id ?? "";

    const row = await db.evidenceFile.findUnique({ where: { id: evidenceId } });
    check("الصف مشفّر في التخزين (encVersion ≥ 1)", !!row && row.encVersion >= 1);
    const blob = Buffer.from(row!.data as Buffer);
    check("لا توقيع PNG نصي في المخزن — مشفّر فعلاً", !blob.subarray(12).subarray(0, 8).equals(PNG_1x1.subarray(0, 8)));
    check("blob = IV+CT+Tag (أكبر من الأصل بالرأسين)", blob.length === PNG_1x1.length + 12 + 16);
    check("حجم الأصل محفوظ في البيانات الوصفية", row!.sizeBytes === PNG_1x1.length);

    const dl = await fetch(`${BASE}/api/blackmail/evidence/${evidenceId}`, {
      headers: { "x-vault-key": VAULT_KEY, "X-Forwarded-For": "192.0.2.88" },
    });
    const got = Buffer.from(await dl.arrayBuffer());
    check("جلب بمفتاح الخزانة الصحيح → بايتات مطابقة بالضبط", dl.status === 200 && got.equals(PNG_1x1));
    // v3.4.3+ — الصور تُقدَّم inline للمعاينة وبقية الأنواع attachment — وكلاهما
    // بلا تخزين مؤقت وبـ nosniff؛ المهم وجود Content-Disposition آمن محدَّد الاسم
    const disp = dl.headers.get("content-disposition") ?? "";
    check("ترويسة تقديم آمنة محددة الاسم (inline للصورة/attachment لغيرها)", disp.includes("filename") && (disp.includes("inline") || disp.includes("attachment")));
    check("بلا تخزين مؤقت مشترك", (dl.headers.get("cache-control") ?? "").includes("no-store"));

    const wrongKey = await fetch(`${BASE}/api/blackmail/evidence/${evidenceId}`, {
      headers: { "x-vault-key": randomBytes(32).toString("base64url"), "X-Forwarded-For": "192.0.2.88" },
    });
    check("مفتاح خزانة آخر → 404 (لا كشف)", wrongKey.status === 404);
  }
  {
    // انتحال نوع: نص مُعلن صورة → رفض بالتوقيع
    const form = new FormData();
    form.append("category", "صورة");
    form.append("file", new Blob([Buffer.from("هذا نص عادي وليس صورة - سيناريو انتحال نوع", "utf8")], { type: "image/png" }), "fake.png");
    const up = await fetch(`${BASE}/api/blackmail/evidence`, {
      method: "POST",
      headers: { "x-vault-key": VAULT_KEY, "X-Forwarded-For": "192.0.2.88" },
      body: form,
    });
    check("نص مُعلن PNG → رفض انتحال نوع (magic bytes)", up.status === 400);
  }
  {
    // ملف أكبر من السقف
    const big = new Uint8Array(5 * 1024 * 1024 + 100);
    big.fill(0x41);
    const form = new FormData();
    form.append("category", "مستند");
    form.append("file", new Blob([big], { type: "text/plain" }), "big.txt");
    const up = await fetch(`${BASE}/api/blackmail/evidence`, {
      method: "POST",
      headers: { "x-vault-key": VAULT_KEY, "X-Forwarded-For": "192.0.2.88" },
      body: form,
    });
    check("ملف أكبر من 5MB → رفض", up.status === 400);
  }
  {
    // صف قديم نصي + الهجرة الموثقة
    const legacyBytes = Buffer.from("PNG-like legacy plaintext payload for migration test", "utf8");
    const legacy = await db.evidenceFile.create({
      data: {
        vaultKeyHash: sha256Hex(VAULT_KEY),
        fileName: "legacy-synthetic.bin",
        mimeType: "image/png",
        sizeBytes: legacyBytes.length,
        category: "أخرى",
        data: new Uint8Array(legacyBytes),
        encVersion: 0,
      },
    });
    const dl1 = await fetch(`${BASE}/api/blackmail/evidence/${legacy.id}`, {
      headers: { "x-vault-key": VAULT_KEY, "X-Forwarded-For": "192.0.2.88" },
    });
    check("صف قديم نصي يُقرأ قبل الهجرة (توافق خلفي)", dl1.status === 200 && Buffer.from(await dl1.arrayBuffer()).equals(legacyBytes));

    const mig = spawnSync("bun", ["scripts/v346-migrate-evidence.ts", "--apply"], {
      cwd: process.cwd(), env: process.env, stdio: ["ignore", "pipe", "pipe"],
    });
    check("سكربت الهجرة نجح", mig.status === 0, (mig.stderr.toString() || mig.stdout.toString()).slice(-120));

    const row = await db.evidenceFile.findUnique({ where: { id: legacy.id } });
    check("الصف صار مشفّراً بعد الهجرة", !!row && row.encVersion >= 1);
    const dl2 = await fetch(`${BASE}/api/blackmail/evidence/${legacy.id}`, {
      headers: { "x-vault-key": VAULT_KEY, "X-Forwarded-For": "192.0.2.88" },
    });
    check("بعد الهجرة: البايتات نفسها تُعاد (لا تحويل صامت)", dl2.status === 200 && Buffer.from(await dl2.arrayBuffer()).equals(legacyBytes));

    // تلاعب مباشر بالقاعدة → فشل صادق
    const tampered = Buffer.from(row!.data as Buffer);
    tampered[20] ^= 0x01;
    await db.evidenceFile.update({ where: { id: legacy.id }, data: { data: new Uint8Array(tampered) } });
    const dl3 = await fetch(`${BASE}/api/blackmail/evidence/${legacy.id}`, {
      headers: { "x-vault-key": VAULT_KEY, "X-Forwarded-For": "192.0.2.88" },
    });
    check("blob مشوّه → 500 صادق بلا أي كشف", dl3.status === 500);
    await db.evidenceFile.delete({ where: { id: legacy.id } });

    const del = await fetch(`${BASE}/api/blackmail/evidence/${evidenceId}`, {
      method: "DELETE",
      headers: { "x-vault-key": VAULT_KEY, "X-Forwarded-For": "192.0.2.88" },
    });
    check("حذف الدليل بمفتاحه → نجاح", del.status === 200);
    const gone = await db.evidenceFile.findUnique({ where: { id: evidenceId } });
    check("الصف حُذف فعلاً", gone === null);
  }

  // ═── 5.4 حظر IP والعدالة ═──
  {
    const BANNED = "192.0.2.201";
    const NORMAL = "192.0.2.202";
    const b = await banIp(BANNED, { reason: "اختبار v346 — حظر يدوي اصطناعي", expiresAt: new Date(Date.now() + 600_000) });
    check("حظر يدوي اصطناعي أُنشئ", b.ok === true);

    const reportBody = {
      category: "ابتزاز مالي",
      platform: "واتساب",
      description: "بلاغ اختبار اصطناعي v346 بمحتوى وهمي بالكامل لتجنب أي بيانات حقيقية للضحايا",
      contactPref: "none",
      consentReferral: false,
    };
    const banned = await post("/api/blackmail/report", reportBody, { "X-Forwarded-For": BANNED });
    check("بلاغ من عنوان محظور → 403", banned.status === 403);
    const normal = await post("/api/blackmail/report", reportBody, { "X-Forwarded-For": NORMAL });
    check("بلاغ من عنوان عادي → 200", normal.status === 200, `got ${normal.status}`);
    const spoof = await post("/api/blackmail/report", reportBody, { "X-Forwarded-For": `1.2.3.4, ${BANNED}` });
    check("XFF مزوّر: الخانة الموثوقة هي الحاسمة (آخر مدخل)", spoof.status === 403);
    const spoof2 = await post("/api/blackmail/report", reportBody, { "X-Forwarded-For": `${BANNED}, 9.9.9.9` });
    check("XFF: إدخال محظور أقصى اليسار لا يحجب (عقد الوكيل الموثوق)", spoof2.status !== 403);

    // العدالة: المساندة الطارئة تبقى متاحة من العنوان المحظور نفسه
    const assist = await post("/api/blackmail/assistance", { topic: "موضوع آخر", message: "أحتاج مساندة اختبارية عاجلة — محتوى اصطناعي بالكامل" }, { "X-Forwarded-For": BANNED });
    check("المساندة الطارئة لا تُحجب بحظر IP (عدالة النطاقات المشتركة)", assist.status !== 403, `got ${assist.status}`);
  }

  // ═── 5.5 الحدود المشتركة حية — عمليتان مستقلتان + 429/Retry-After ═──
  {
    const runProbe = () =>
      new Promise<{ allowed: number; blocked: number; sawUnavailable: boolean }>((resolve, reject) => {
        const p = spawn("bun", ["scripts/v346-count-probe.ts", "192.0.2.77", "20"], {
          cwd: process.cwd(), env: process.env, stdio: ["ignore", "pipe", "pipe"],
        });
        let out = "";
        p.stdout.on("data", (d) => (out += d));
        p.on("error", reject);
        p.on("close", () => resolve(JSON.parse(out.trim().split("\n").filter(Boolean).pop() ?? "{}")));
      });
    const [p1, p2] = await Promise.all([runProbe(), runProbe()]);
    const totalAllowed = p1.allowed + p2.allowed;
    check("عمليتان مستقلتان لا تتجاوزان سقف التقديم أبداً (≤3 من 20)", totalAllowed <= 3, `allowed=${totalAllowed}`);
    check("كل المحاولات محسوبة (لا فقدان طلبات)", p1.allowed + p1.blocked === 20 && p2.allowed + p2.blocked === 20);
    check("لا تعطل خلفية أثناء العد", !p1.sawUnavailable && !p2.sawUnavailable);

    // حد الدخول الحي: 21 محاولة فاشلة بمعرفات فريدة → 429 + Retry-After
    let got429 = false;
    let retryAfter = "";
    for (let i = 0; i < 21; i++) {
      const r = await post("/api/auth/login", { identifier: `v346user${randomUUID().slice(0, 8)}`, password: "wrong-pass-test" }, { "X-Forwarded-For": "192.0.2.99" });
      if (r.status === 429) {
        got429 = true;
        retryAfter = r.headers.get("Retry-After") ?? "";
        break;
      }
    }
    check("تخمين الدخول من مصدر واحد → 429 عند السقف", got429);
    check("429 يحمل Retry-After صالحاً", Number(retryAfter) > 0);
  }

  // ═── 5.6 تعطل جدول العدادات → fail-closed على الحرج، تسامح على القراءة ═──
  {
    await db.$executeRawUnsafe(`DROP TABLE "RateLimitBucket"`);
    const rep = await post("/api/blackmail/report", {
      category: "ابتزاز مالي", platform: "واتساب",
      description: "بلاغ اختبار أثناء تعطل خلفية العدادات — يجب أن يرفض آمناً",
      contactPref: "none", consentReferral: false,
    }, { "X-Forwarded-For": "192.0.2.210" });
    check("تقديم البلاغ عند التعطل → 503 (لا سقف مفتوح)", rep.status === 503);
    const mng = await post("/api/blackmail/manage", { reference: "AB-TESTST", pin: "AAAA-BBBB", action: "check" }, { "X-Forwarded-For": "192.0.2.211" });
    check("إدارة البلاغ (تخمين PIN) عند التعطل → رفض مغلق", mng.status === 503 || mng.status === 429);
    const trk = await post("/api/blackmail/track", { ref: "AB-TESTST", code: "AAAA-BBBB" }, { "X-Forwarded-For": "192.0.2.212" });
    check("تتبع البلاغ الخاص يرفض 503 عند تعطل عدادات التحقق", trk.status === 503);
    await db.$executeRawUnsafe(
      `CREATE TABLE "RateLimitBucket" ("key" TEXT NOT NULL PRIMARY KEY, "count" INTEGER NOT NULL DEFAULT 0, "windowStart" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL)`
    );
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "RateLimitBucket_updatedAt_idx" ON "RateLimitBucket"("updatedAt")`);
    console.log("  (الجدول أعيد إنشاؤه — تهدئة إعادة المحاولة 30 ثانية سارية على الصارم)");
  }
}

console.log(`\n════ النتيجة: ${pass} ناجح، ${fail} فاشل ════`);
process.exit(fail === 0 ? 0 : 1);
