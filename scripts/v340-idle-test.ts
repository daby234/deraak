#!/usr/bin/env bun
/**
 * اختبار مهلة الخمول للمالك — v3.4.0. يعمل على خادم scratch معزول حصراً
 * (بقاعدة مؤقتة — لا يلمس قاعدة الإنتاج ولا كلمة المالك الحقيقية).
 * التشغيل: bun scripts/v340-idle-test.ts http://127.0.0.1:3100
 * يشترط أن الخادمScratch يعمل بـ OWNER_SESSION_IDLE_HOURS≈0.002 (≈7 ثوانٍ).
 */
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

const BASE = process.argv[2] ?? "http://127.0.0.1:3100";
const DB = "file:/home/z/my-project/db/scratch-v340.db";
let pass = 0;
let fail = 0;
function check(name: string, cond: boolean): void {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}`);
  }
}

const PW = `IdleDrill-${randomBytes(9).toString("base64url")}Aa1!`;

async function main() {
  console.log(`\n=== اختبار مهلة خمول جلسة المالك — ${BASE} ===\n`);

  // 0) إسناد مالك على قاعدة scratch عبر CLI الرسمي (stdin حصراً — بلا argv/بيئة)
  const provision = spawnSync(
    "bash",
    ["-c", `printf '%s\\n%s\\n' "$PW" "$PW" | DATABASE_URL="$DB" bun scripts/owner-setup.ts`],
    {
      cwd: "/home/z/my-project",
      env: { ...process.env, PW, DB },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  check("إسناد مالك scratch عبر owner-setup.ts (CLI بإدخال stdin)", provision.status === 0);

  // 1) دخول صحيح → 200 + كوكي
  const login = await fetch(`${BASE}/api/owner/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ password: PW }),
  });
  const setCookie = login.headers.get("set-cookie") ?? "";
  const cookie = setCookie.match(/deraak_owner=([^;]*)/)?.[1];
  check(`دخول بكلمة الإسناد scratch → 200 (حصل ${login.status})`, login.ok);
  check("الكوكي HttpOnly صدر في الاستجابة", setCookie.includes("HttpOnly") && !!cookie);

  // 2) فحص الجلسة فوراً → صالحة
  const s1 = await fetch(`${BASE}/api/owner/session`, { headers: { Cookie: `deraak_owner=${cookie}` }, cache: "no-store" });
  check(`فحص الجلسة قبل الخمول → 200 (حصل ${s1.status})`, s1.ok);

  // 3) انتظار ما بعد مهلة الخمول (~7 ثوانٍ) + هامش
  console.log("  … انتظار انقضاء مهلة الخمول (10 ثوانٍ)");
  await new Promise((r) => setTimeout(r, 10_000));

  // 4) فحص الجلسة بعد الخمول → 401 (إبطال موثق)
  const s2 = await fetch(`${BASE}/api/owner/session`, { headers: { Cookie: `deraak_owner=${cookie}` }, cache: "no-store" });
  check(`فحص الجلسة بعد تجاوز الخمول → 401 مُبطل (حصل ${s2.status})`, s2.status === 401);

  // 5) الدخول من جديد يعمل (الإبطال لم يمس الاعتماد نفسه)
  const relogin = await fetch(`${BASE}/api/owner/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ password: PW }),
  });
  check(`دخول جديد بعد الإبطال → 200 (حصل ${relogin.status})`, relogin.ok);

  console.log(`\n=== النتيجة: ${pass} ناجح، ${fail} فاشل ===`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("فشل تشغيل الاختبار:", e instanceof Error ? e.message : e);
  process.exit(1);
});
