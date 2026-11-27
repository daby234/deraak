#!/usr/bin/env bun
/**
 * مصفوفة قبول v3.6.1-الدفعات الثانية — البنود 1،2،5،6،12،13،15.
 * bun scripts/v362-tests.ts <base-url>   (على قاعدة scratch حصراً)
 */
import { db } from "@/lib/db";
import { runAdvancedScan } from "@/lib/security/url-scanner";
import tls from "node:tls";
import { EventEmitter } from "node:events";
import { lookupHashes } from "@/lib/blackmail/crypto";
import { evidenceKeyRing, decryptEvidence, evidenceFingerprint } from "@/lib/blackmail/evidence-crypto";
import { sha256Hex } from "@/lib/blackmail/crypto";
import { getIP, clientIpFrom } from "@/lib/auth/ip";
import { banIp, isIpBanned, ipBanGuard } from "@/lib/auth/ipban";
import { ipHash } from "@/lib/auth/ip";
import { BLACKMAIL_CATEGORIES, BLACKMAIL_PLATFORMS } from "@/lib/blackmail/constants";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";

let pass = 0, fail = 0;
function check(name: string, cond: boolean, extra?: string): void {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`); }
}

if (!/scratch/i.test(process.env.DATABASE_URL ?? "")) {
  console.error("❌ Suite v362 على قاعدة scratch حصراً");
  process.exit(1);
}
const BASE = process.argv[2];
if (!BASE) { console.error("الاستخدام: bun scripts/v362-tests.ts <base-url>"); process.exit(1); }

/* تنظيف مسبق حتمي */
await db.urlScan.deleteMany({ where: { host: { contains: "v362" } } });
await db.urlScan.deleteMany({ where: { host: { contains: "legacy" } } });
await db.checkLog.deleteMany({ where: { value: { contains: "v362" } } });
await db.checkLog.deleteMany({ where: { value: { contains: "legacy" } } });
const u362 = await db.user.findMany({ where: { username: { startsWith: "u362" } } });
await db.verificationCode.deleteMany({ where: { userId: { in: u362.map((u) => u.id) } } });
await db.blackmailReport.deleteMany({ where: { ownerId: { in: u362.map((u) => u.id) } } });
await db.blackmailReport.deleteMany({ where: { reference: { contains: "V362" } } });
await db.user.deleteMany({ where: { username: { startsWith: "u362" } } });
await db.forensicTimelineEvent.deleteMany({ where: { label: { contains: "v362" } } });
await db.evidenceFile.deleteMany({ where: { fileName: { contains: "v362" } } });
await db.bannedIP.deleteMany({});

/* ═══════════ S1 — بند 5: الحارس ملزم لكل اتصال وجهة ═══════════ */
console.log("— بند 5 (مكتبة): رفض الحارس = صفر اتصال وجهة (fetch/TLS/DNS) —");
{
  const origFetch = globalThis.fetch;
  const origTlsConnect = tls.connect;
  let destFetches = 0, destTls = 0, destDns = 0;
  try {
    globalThis.fetch = (async (input: unknown, init?: unknown) => {
      const url = typeof input === "string" ? input : String((input as { url?: string })?.url ?? input);
      // الاتصال بالوجهة = مضيف الطلب هو الهدف ذاته؛ استعلام جهة استخبارات عن
      // الاسم (otx...) ليس اتصالاً بالوجهة — الحارس يلزم اتصالات الوجهة حصراً.
      let host = "";
      try { host = new URL(url).host; } catch { /* ليس رابطاً */ }
      if (host === "127.0.0.1") { destFetches++; return new Response("{}", { status: 200 }); }
      return new Response("[]", { status: 200 }); // مصادر خارجية
    }) as typeof fetch;
    const stubConnect = (opts: { host?: string }, cb?: (e: Error | null) => void): tls.TLSSocket => {
      if (opts?.host === "127.0.0.1") destTls++;
      const sock = new EventEmitter();
      (sock as unknown as { destroy(): void }).destroy = () => {};
      (sock as unknown as { getPeerCertificate(): unknown }).getPeerCertificate = () => ({});
      process.nextTick(() => cb?.(new Error("probe-blocked")));
      return sock as unknown as tls.TLSSocket;
    };
    tls.connect = stubConnect as unknown as typeof tls.connect;
    const report = await runAdvancedScan("http://127.0.0.1:9/v362-guard-probe");
    check("الفحص يكتمل بلا أي اتصال وجهة (fetch=0)", destFetches === 0, `destFetches=${destFetches}`);
    check("بلا أي اتصال TLS وجهة (فحص الشهادة محكوم)", destTls === 0, `destTls=${destTls}`);
    const st = (id: string) => report.tests.find((t) => t.id === id)?.status;
    // هدف http: الشهادة تُعاد تحذيراً محلياً بلا أي اتصال TLS (لا يوجد TLS أصلاً)
    check("هدف http: الشهادة تحذير محلي بلا اتصال", st("ssl") === "warn", `ssl=${st("ssl")}`);
    // هدف https محجوب: الفحص نفسه يجب أن يُترك skippped بالحارس بلا اتصال شهادة
    const reportHttps = await runAdvancedScan("https://127.0.0.1:443/v362-guard-probe");
    const stHttps = reportHttps.tests.find((t) => t.id === "ssl")?.status;
    check("هدف https محجوب: فحص الشهادة skipped بواسطة الحارس", stHttps === "skipped", `ssl=${stHttps}`);
    check("فحص التوجيهات: محكوم بالحارس", ["skipped", "error"].includes(st("redirects") ?? ""), `redirects=${st("redirects")}`);
    check("تحليل المحتوى: محكوم بالحارس", ["skipped", "error"].includes(st("content_scan") ?? ""), `content=${st("content_scan")}`);
    check("بلاغات درعك تعمل رغم رفض الحارس (وجهة مختلفة)", report.tests.some((t) => t.id === "local_reports"));
  } finally {
    globalThis.fetch = origFetch;
    tls.connect = origTlsConnect;
  }
}

/* ═══════════ S2 — بند 2: تنقية scan/url + الاحتفاظ + الترحيل التصحيحي ═══════════ */
console.log("— بند 2 (HTTP): تنقية UrlScan/CheckLog + ترحيل تصحيحي للصفوف القديمة —");
{
  // صفوف قديمة خام كما كانت قبل ترحيل v3.4.6 (رابط بكامل أجزائه + تقرير بروابط داخلية + بلا انتهاء)
  const legacyRaw = "http://bob:hunter2@legacy-v362.web/login?session=SECRET-TOKEN&next=%2Fpay";
  const legacyScan = await db.urlScan.create({
    data: {
      url: legacyRaw, host: "legacy-v362.web", score: 55, verdict: "suspicious", tier: "medium", badgeMark: "partial",
      reportJson: JSON.stringify({
        url: legacyRaw, host: "legacy-v362.web", score: 55, privacyNote: "صف قديم",
        // علم الترحيل 20261125120000 كما يُختم على الصفوف القديمة فعلاً
        privacySweep: "pending",
        tests: [{ id: "redirects", detail: "قفزة إلى https://legacy-v362.web/checkout?card=4111111111111111" }],
      }),
    },
  });
  await db.checkLog.create({ data: { kind: "url", value: "http://old-legacy-v362.web/a?b=c", verdict: "safe", score: 5 } });

  const before = await db.urlScan.count();
  const res = await fetch(`${BASE}/api/scan/url`, { method: "POST", headers: { "Content-Type": "application/json", Origin: BASE }, body: JSON.stringify({ url: "http://fresh-scan-v362.invalid/pay?uid=999" }) });
  const body = (await res.json()) as { report?: { url?: string }; error?: string };
  check("فحص رابط اصطناعي يكتمل ويخزن", res.ok && Boolean(body.report), body.error ?? "");

  // انتظار المسح التصحيحي (fire-and-forget بالمسار) — استطلاع حتى 20 ثانية
  let done = false;
  for (let i = 0; i < 40 && !done; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const rows = await db.urlScan.findMany({ where: { host: { contains: "v362" } } });
    const legacy = rows.find((r) => r.host === "legacy-v362.web");
    done = Boolean(legacy?.reportJson.includes('"privacySweep":"done"'));
  }
  check("المسح التصحيحي اكتمل (علم privacySweep=done)", done);

  const legacyRow = await db.urlScan.findUnique({ where: { id: legacyScan.id } });
  const allJson = legacyRow?.reportJson ?? "";
  check("الصف القديم: url انزل لمضيفه حصراً", legacyRow?.url === "legacy-v362.web", `url=${legacyRow?.url}`);
  check("الصف القديم: لا بيانات دخول ولا استعلام في أي نص", !allJson.includes("bob:") && !allJson.includes("hunter2") && !allJson.includes("session=SECRET") && !allJson.includes("card=4111"));
  check("الصف القديم: الروابط الداخلية للتقرير نُقّيت للمضيف (بلا مسار ولا بطاقة)", allJson.includes("legacy-v362.web") && !allJson.includes("/checkout") && !allJson.includes("card=4111"));
  check("الصف القديم: انتهاء احتفاظ مضبوط", Boolean(legacyRow?.expiresAt));
  const after = await db.urlScan.count();
  check("سلامة العلاقات: لا حذف للصفوف أثناء التصحيح (استئناف آمن)", after >= before);

  const newRow = await db.urlScan.findFirst({ where: { host: { contains: "fresh-scan-v362" } } });
  check("الصف الجديد: مضيف حصراً منذ الإنشاء", newRow?.url === "fresh-scan-v362.invalid", `url=${newRow?.url}`);
  check("الصف الجديد: التقرير المخزن بلا أي مسار/استعلام", !(newRow?.reportJson ?? "").includes("/pay") && !(newRow?.reportJson ?? "").includes("uid=999"));
  check("الصف الجديد: انتهاء احتفاظ مضبوط", Boolean(newRow?.expiresAt));

  const legacyLog = await db.checkLog.findFirst({ where: { value: { contains: "old-legacy" } } });
  check("CheckLog القديم: انتهاء احتفاظ أُضيف للمصفوفة بلا انتهاء", Boolean(legacyLog?.expiresAt));
  const newLog = await db.checkLog.findFirst({ where: { value: { contains: "fresh-scan-v362" } } });
  check("CheckLog الجديد: مضيف حصراً بلا مسار/استعلام", newLog?.value === "fresh-scan-v362.invalid", `value=${newLog?.value}`);

  // idempotency: فحص ثانٍ لا يعيد تنقية ولا يكسر شيئاً
  await fetch(`${BASE}/api/scan/url`, { method: "POST", headers: { "Content-Type": "application/json", Origin: BASE }, body: JSON.stringify({ url: "http://fresh-scan-v362.invalid/2" }) });
  await new Promise((r) => setTimeout(r, 1500));
  const legacyAfter2 = await db.urlScan.findUnique({ where: { id: legacyScan.id } });
  check("إعادة التشغيل idempotent (الصف مستقر)", legacyAfter2?.url === "legacy-v362.web" && legacyAfter2?.reportJson.includes('"privacySweep":"done"'));
}

/* ═══════════ S3 — بند 12: فصل تاريخ الحادثة عن الاستلام الموثق ═══════════ */
console.log("— بند 12 (HTTP): خط زمني — الادعاء مقابل الاستلام الموثق بالبصمة —");
{
  const key = createHash("sha256").update(randomUUID()).digest("hex"); // 64-hex — صيغة vaultKeyFrom
  const vk = lookupHashes(key)[lookupHashes(key).length - 1];
  const fileBytes = Buffer.from("v362-evidence-plaintext");
  const ev = await db.evidenceFile.create({
    data: {
      vaultKeyHash: vk, fileName: "v362-shot.png", mimeType: "image/png", sizeBytes: fileBytes.length,
      category: "لقطة شاشة", data: new Uint8Array(fileBytes), sha256: createHash("sha256").update(fileBytes).digest("hex"),
    },
  });
  const claim = "2026-01-02T08:30:00.000Z";
  const post = await fetch(`${BASE}/api/blackmail/timeline`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: BASE, "x-vault-key": key },
    body: JSON.stringify({ label: "v362 قيدت الحادثة باللقطة", occurredAt: claim, evidenceId: ev.id }),
  });
  const pj = (await post.json()) as { event?: { at: number; verified: boolean; documented: { receivedAt: number; sha256: string | null } | null }; error?: string };
  check("ربط حدث بدليل ينجح", post.status === 201, pj.error ?? "");
  check("at = تاريخ الحادثة المدخل (ادعاء)", pj.event?.at === Date.parse(claim));
  check("documented = وقت استلام الدليل الفعلي", pj.event?.documented?.receivedAt === ev.uploadedAt.getTime());
  check("documented = بصمة الدليل", pj.event?.documented?.sha256 === ev.sha256);

  const postManual = await fetch(`${BASE}/api/blackmail/timeline`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: BASE, "x-vault-key": key },
    body: JSON.stringify({ label: "v362 حدث يدوي بلا دليل", occurredAt: "2026-01-05T10:00:00.000Z", evidenceId: "" }),
  });
  check("حدث يدوي يُسجل 201", postManual.status === 201);
  const get = await fetch(`${BASE}/api/blackmail/timeline`, { headers: { Origin: BASE, "x-vault-key": key } });
  const gj = (await get.json()) as { events?: Array<{ verified: boolean; documented: { receivedAt: number } | null }>; note: string };
  if (!gj.events) {
    check("GET الخط الزمني يعيد أحداثاً", false, JSON.stringify(gj).slice(0, 120));
    gj.events = [];
    gj.note = "";
  }
  const evEvent = gj.events.find((e) => e.verified === true);
  const userEvent = gj.events.find((e) => e.verified === false);
  check("GET: حدث الدليل يحمل الاستلام الموثق", Boolean(evEvent?.documented));
  check("GET: حدث يدوي بلا أي توثيق (documented=null)", Boolean(userEvent) && userEvent?.documented === null);
  check("الملاحظة تعلن الفصل صراحة", gj.note.includes("استلام الدليل") && gj.note.includes("ادعاء"));
}

/* ═══════════ S4 — بند 13: ownerRef قبل البصمة ═══════════ */
console.log("— بند 13 (HTTP): حسابان يشتركان في IP — بلا تصادم بصمة، ومنع التكرار للحساب نفسه —");
{
  const XFF = `203.0.113.${100 + Math.floor(Math.random() * 120)}`; // عشوائي لكل تشغيل — قابلية تكرار بلا تصادم حصص الدقيقة
  const jar = new Map<string, string>();
  const register = async (username: string) => {
    const r = await fetch(`${BASE}/api/auth/register`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: BASE, "X-Forwarded-For": XFF },
      body: JSON.stringify({ name: `مختبر ${username}`, username, password: "suite-pass-362-x" }),
    });
    jar.set(username, r.headers.get("set-cookie")?.split(";")[0] ?? "");
    return r.status;
  };
  await register("u362_a");
  await register("u362_b");

  const send = async (username: string | null) => {
    const r = await fetch(`${BASE}/api/blackmail/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE, "X-Forwarded-For": XFF, ...(username ? { Cookie: jar.get(username) ?? "" } : {}) },
      body: JSON.stringify({
        category: BLACKMAIL_CATEGORIES[0], platform: BLACKMAIL_PLATFORMS[0] ?? "other",
        description: "بلاغ اصطناعي v362 لاختبار بصمة منع التكرار بين حسابين يشتركان في عنوان واحد بلا تصادم",
        source: "form",
      }),
    });
    return (await r.json()) as { reference?: string; duplicate?: boolean; error?: string };
  };
  const r1 = await send("u362_a");
  const r2 = await send("u362_b");
  check("الحساب الأول: بلاغ أنشئ", Boolean(r1.reference) && !r1.duplicate, r1.error ?? "");
  check("الحساب الثاني بنفس IP والمحتوى: بلاغ مستقل (لا تصادم بصمة)", Boolean(r2.reference) && !r2.duplicate && r2.reference !== r1.reference, JSON.stringify(r2).slice(0, 140));
  const r1again = await send("u362_a");
  check("الحساب نفسه يكرر خلال ثوانٍ: duplicate=true (منع التكرار باقٍ)", r1again.duplicate === true && r1again.reference === r1.reference);

  const XFF2 = `203.0.113.${250 + Math.floor(Math.random() * 5)}`; // زائر من عنوان آخر مستقل
  const sendVisitor = async () => {
    const r = await fetch(`${BASE}/api/blackmail/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE, "X-Forwarded-For": XFF2 },
      body: JSON.stringify({
        category: BLACKMAIL_CATEGORIES[0], platform: BLACKMAIL_PLATFORMS[0] ?? "other",
        description: "بلاغ اصطناعي v362 لاختبار بصمة منع التكرار بين حسابين يشتركان في عنوان واحد بلا تصادم",
        source: "form",
      }),
    });
    return (await r.json()) as { reference?: string; duplicate?: boolean; error?: string };
  };
  const v1 = await sendVisitor();
  const v2 = await sendVisitor();
  check("الزائر (بلا جلسة): أول بلاغ ينشئ وفق السياسة الحالية (هاش IP)", Boolean(v1.reference) && !v1.duplicate);
  check("الزائر: إعادة فورية نفس المحتوى → duplicate (سلوك السياسة القائم)", v2.duplicate === true);
}

/* ═══════════ S5 — بند 6: ثقة ترويسات IP + الحظر والرفع + Caddyfile ═══════════ */
console.log("— بند 6 (مكتبة+إعداد): عنوان الزائر عبر الوكيل، الحظر والرفع، وجهة ثابتة —");
{
  const req = new Request("http://local/x", { headers: { "x-forwarded-for": "198.51.100.42" } });
  check("عنوان الزائر يُشتق من الوكيل الموثوق الواحد (TRUSTED_PROXY_COUNT=1)", getIP(req) === "198.51.100.42" || clientIpFrom(req) === "198.51.100.42", `ip=${clientIpFrom(req)}`);
  const banRes = await banIp("198.51.100.42", { reason: "v362-suite" });
  check("حظر العنوان المشتق ينجح", banRes.ok === true);
  check("الحارس يرد 403 لعنوان محظور", (await ipBanGuard(new Request("http://local/x", { headers: { "x-forwarded-for": "198.51.100.42" } })))?.status === 403);
  await db.bannedIP.deleteMany({});
  check("بعد الرفع: الحارس يسمح", (await ipBanGuard(new Request("http://local/x", { headers: { "x-forwarded-for": "198.51.100.42" } }))) === null);
  const caddyActive = readFileSync("Caddyfile", "utf8")
    .split("\n")
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n");
  check("Caddyfile: بلا وكيل ديناميكي من الاستعلام (XTransformPort أُزيل من السطور الفعلية)", !caddyActive.includes("XTransformPort"));
  check("Caddyfile: وجهة ثابتة من إعداد المشغّل (DERAAK_UPSTREAM)", caddyActive.includes("DERAAK_UPSTREAM"));
}

/* ═══════════ S6 — بند 15: هجرة الأدلة الموروثة + مطابقة البصمة بعد التنزيل ═══════════ */
console.log("— بند 15 (مكتبة+سكربت): هجرة التشفير الموروث — البصمة مطابقة بعد الاستعادة —");
{
  const key = randomUUID();
  const vk = lookupHashes(key)[lookupHashes(key).length - 1];
  const plaintext = Buffer.from(`v362-evidence-file-${randomUUID()}`);
  const originalHash = createHash("sha256").update(plaintext).digest("hex");
  await db.evidenceFile.create({
    data: {
      vaultKeyHash: vk, fileName: "v362-legacy.bin", mimeType: "application/octet-stream",
      sizeBytes: plaintext.length, category: "أخرى", data: new Uint8Array(plaintext), sha256: originalHash,
      encVersion: 0, // صف موروث نصي (قبل v3.4.6)
    },
  });
  const env = { ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? "" };
  const dry = spawnSync("bun", ["scripts/v346-migrate-evidence.ts"], { env, encoding: "utf8", timeout: 120_000 });
  check("فحص جاف يعمل ويعد الصفوف الموروثة", dry.status === 0 && /\d/.test(dry.stdout), `status=${dry.status}`);

  const apply = spawnSync("bun", ["scripts/v346-migrate-evidence.ts", "--apply"], { env, encoding: "utf8", timeout: 120_000 });
  check("الهجرة تنفذ بنجاح على scratch", apply.status === 0, apply.stderr.slice(0, 120));

  const ring = evidenceKeyRing();
  const rows = await db.evidenceFile.findMany({ where: { fileName: "v362-legacy.bin" } });
  const row = rows[0];
  check("الصف هُاجر: encVersion أصبح نسخة المفتاح الحالية", Boolean(row && ring.current && row.encVersion === ring.current.version), `enc=${row?.encVersion}`);
  const decrypted = decryptEvidence(Buffer.from(row.data as Uint8Array), row.encVersion, ring);
  check("الاستعادة (بعد التنزيل): البايتات مطابقة — بصمة SHA-256 تطابق الأصل", evidenceFingerprint(decrypted) === originalHash.slice(0, 16));
  check("التحقق المزدوج: هاش الوحدة = البصمة المخزنة", createHash("sha256").update(decrypted).digest("hex") === row.sha256);
  await db.evidenceFile.deleteMany({ where: { fileName: "v362-legacy.bin" } });
}

console.log(`\n════ النتيجة: ${pass} ناجح، ${fail} فاشل ════`);
process.exit(fail === 0 ? 0 : 1);
