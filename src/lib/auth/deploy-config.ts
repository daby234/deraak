/**
 * v3.4.5 — تحقق إعداد النشر عند الإقلاع — بلا أسرار ولا قيم مثبتة في المصدر.
 *
 * الدرس المستخلص: كان المصدر يحمل نطاق معاينة جلسة معينة (APP_PUBLIC_ORIGIN) وعدد
 * وكلاء مثبتاً — قيم جلستين خلفيتين مقنعتين كـ«إعداد». الصحيح: النشر يمرر قيمه عبر
 * البيئة، والمصدر يتحقق صارماً عند الإقلاع ويعلن بصدق ماذا وجد وماذا افتقد —
 * برسائل تشخيص تذكر أسماء المتغيرات حصراً ولا تطبع أي قيمة سرية.
 *
 * القرارات التي تُشتق هنا (وتُستهلك من rate-limit/session):
 * - وضع الحد من المعدل: shared-db / single-process / unconfigured.
 * - ثقة الوكيل: CIDR صريح، عدّاد صريح، افتراض طوبولوجيا موثق، أو لا شيء.
 * - الأصول المعلنة: APP_PUBLIC_ORIGIN / APP_PUBLIC_ORIGINS بعد التحقق من الصيغة.
 */

import { parseEnv } from "node:util";

export interface DeployConfigReport {
  env: "production" | "development" | "other";
  rateLimitMode: "shared-db" | "single-process" | "unconfigured";
  proxyTrust: "explicit-cidr" | "explicit-count" | "topology-default" | "none";
  /** الأصول المعلنة الصالحة (scheme+host حصراً — لا مسارات ولا استعلامات) */
  origins: string[];
  /** إدخالات أصول صيغتها باطل — تُتجاهل عند التشغيل ويُعلن عنها */
  invalidOriginEntries: boolean;
  problems: string[];
  notes: string[];
}

/**
 * جذر التشغيل مستقل عن مكان الاستضافة. سكربت التشغيل يمرر الجذر صراحةً؛
 * تشغيل Next standalone مباشرةً يبقى متوافقاً رغم انتقال cwd إلى .next/standalone.
 * لا بحث في نظام الملفات ولا مسار خاص بمزوّد استضافة.
 */
export function resolveProjectRoot(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): string {
  // مواقع إعداد التشغيل ليست أصولاً ليتتبعها Turbopack أثناء بناء الحزمة.
  const path = process.getBuiltinModule("node:path") as typeof import("node:path");
  if (env.DERAAK_PROJECT_ROOT?.trim()) return path.resolve(cwd, env.DERAAK_PROJECT_ROOT.trim());
  const current = path.resolve(cwd);
  if (path.basename(current) === "standalone" && path.basename(path.dirname(current)) === ".next") {
    return path.resolve(current, "../..");
  }
  return current;
}

/** المسارات النسبية لإعدادات الخادم وسجلاته تُحل دائماً من الجذر نفسه. */
export function resolveProjectFile(path: string, env: NodeJS.ProcessEnv = process.env): string {
  const runtimePath = process.getBuiltinModule("node:path") as typeof import("node:path");
  return runtimePath.resolve(resolveProjectRoot(env), path);
}

/** يُعاد الحل عند كل استدعاء حتى لا تُخزّن تغييرات إعداد النشر في كاش الموديول. */
export function resolveDeployEnvFile(env: NodeJS.ProcessEnv = process.env): string {
  return resolveProjectFile(env.DEPLOY_ENV_FILE?.trim() || "db/deploy.env", env);
}

/**
 * ملف نشر خادمي اختياري: db/deploy.env افتراضياً، أو DEPLOY_ENV_FILE من البيئة.
 * القراءة لا تنفذ محتوى الملف ولا توسعه كأوامر shell، ولا تُضمّن ملف الأسرار في الحزمة.
 */
export function readDeployEnvFile(path?: string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  try {
    // إعداد خارجي وقت التشغيل، وليس ملفاً ينبغي أن يتتبعه مُجمّع Next وينسخه.
    const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
    const file = path === undefined ? resolveDeployEnvFile(env) : resolveProjectFile(path, env);
    const parsed = parseEnv(fs.readFileSync(file, "utf8"));
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) out[key] = value;
    }
    return out;
  } catch {
    /* الملف غائب → لا شيء يُدمج — القيم من البيئة أو الافتراضات الموثقة */
    return {};
  }
}

/** ملء الفراغات من ملف النشر — يُستدعى عند الإقلاع (instrumentation) حصراً */
export function applyDeployEnvFile(env: NodeJS.ProcessEnv = process.env): number {
  const file = readDeployEnvFile(undefined, env);
  let filled = 0;
  for (const [k, v] of Object.entries(file)) {
    if (env[k] === undefined || env[k] === "") {
      env[k] = v;
      filled++;
    }
  }
  return filled;
}

/** الأصول المعلنة بعد التحقق — الواجهة الوحيدة التي تقرأها session.ts */
export function configuredPublicOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = [
    ...(env.APP_PUBLIC_ORIGIN ? [env.APP_PUBLIC_ORIGIN] : []),
    ...(env.APP_PUBLIC_ORIGINS ? env.APP_PUBLIC_ORIGINS.split(",") : []),
  ];
  const ok: string[] = [];
  for (const entry of raw) {
    try {
      const u = new URL(entry.trim());
      if (u.protocol !== "https:" && u.protocol !== "http:") continue;
      ok.push(`${u.protocol}//${u.host.toLowerCase()}`);
    } catch {
      /* تُعلن كمشكلة في validateDeployConfig وتُتجاهل هنا */
    }
  }
  return ok;
}

export function validateDeployConfig(env: NodeJS.ProcessEnv = process.env): DeployConfigReport {
  const envKind = env.NODE_ENV === "production" ? "production" : env.NODE_ENV === "development" ? "development" : "other";
  const problems: string[] = [];
  const notes: string[] = [];

  // ── وضع الحد من المعدل ──
  let rateLimitMode: DeployConfigReport["rateLimitMode"] = "unconfigured";
  if (env.RATE_LIMIT_BACKEND === "db") rateLimitMode = "shared-db";
  else if (env.RATE_LIMIT_SINGLE_PROCESS === "1") rateLimitMode = "single-process";

  if (envKind === "production") {
    if (rateLimitMode === "unconfigured") {
      problems.push(
        "إعداد الحد من المعدل غير مكتمل: لا RATE_LIMIT_BACKEND=db ولا RATE_LIMIT_SINGLE_PROCESS=1 — " +
          "المسارات المتميزة (إدارة الفريق/المالك) تفشل مغلقة بـ503 حتى يُضبط أحد المتغيرين من بيئة النشر."
      );
    }
    if (rateLimitMode === "single-process") {
      notes.push("الحد من المعدل بذاكرة العملية — صحيح حصراً لنشر بعملية واحدة؛ النشر متعدد العمليات يتطلب RATE_LIMIT_BACKEND=db (أو خلفية ذرية خارجية).");
    }
    if (rateLimitMode === "shared-db") {
      notes.push("الحد من المعدل بخلفية القاعدة المشتركة — ينسق العمليات على مضيف واحد (SQLite)؛ تعدد المضيفين يتطلب Redis/PostgreSQL.");
    }
  }

  // ── ثقة الوكيل ──
  const cidrs = (env.TRUSTED_PROXIES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  let proxyTrust: DeployConfigReport["proxyTrust"] = "none";
  if (cidrs.length > 0) {
    proxyTrust = "explicit-cidr";
  } else if (env.TRUSTED_PROXY_COUNT !== undefined && env.TRUSTED_PROXY_COUNT !== "") {
    const n = Math.max(0, Math.floor(Number(env.TRUSTED_PROXY_COUNT)));
    if (!Number.isFinite(n)) {
      problems.push("TRUSTED_PROXY_COUNT قيمة غير رقمية — ستُعامل صفراً (لا ثقة بأي ترويسة) ويُعلن عنها.");
    }
    proxyTrust = "explicit-count";
  } else if (envKind === "production") {
    proxyTrust = "topology-default";
    notes.push(
      "TRUSTED_PROXY_COUNT غير مضبوط — يُفترض وكيل أمامي واحد (طوبولوجيا المنصة الموثقة، غير سري). " +
        "مرّر العدد الصريح من بيئة النشر إن اختلفت الطوبولوجيا."
    );
  }
  if (envKind === "production" && proxyTrust === "none") {
    notes.push("لا ثقة بأي وكيل — استخراج IP العميل سيعيد unknown وحظر IP متعطل؛ هكذا فقط إن كان التطبيق مكشوفاً بلا وكيل أمامي.");
  }

  // ── الأصول المعلنة ──
  const rawOrigins = [
    ...(env.APP_PUBLIC_ORIGIN ? [env.APP_PUBLIC_ORIGIN] : []),
    ...(env.APP_PUBLIC_ORIGINS ? env.APP_PUBLIC_ORIGINS.split(",") : []),
  ];
  let invalidOriginEntries = false;
  for (const entry of rawOrigins) {
    try {
      const u = new URL(entry.trim());
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("scheme");
    } catch {
      invalidOriginEntries = true;
    }
  }
  const origins = configuredPublicOrigins(env);
  if (invalidOriginEntries) {
    problems.push("إدخال غير صالح في APP_PUBLIC_ORIGIN/APP_PUBLIC_ORIGINS — الإدخالات الباطلة تُتجاهل؛ صحّح الصيغة (scheme://host[:port]).");
  }
  if (envKind === "production" && origins.length === 0) {
    notes.push(
      "لا أصول معلنة — فحص الأصل (CSRF) يعمل بمطابقة Host-of-record وآخر حلبة في x-forwarded-host (عند ثقة الوكيل). " +
        "لسياسة أصل صريحة أكثر صرامة مرّر APP_PUBLIC_ORIGIN من بيئة النشر."
    );
  }

  return { env: envKind, rateLimitMode, proxyTrust, origins, invalidOriginEntries, problems, notes };
}
