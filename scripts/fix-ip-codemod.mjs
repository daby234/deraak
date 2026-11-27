#!/usr/bin/env node
/**
 * codemod F — استبدال قراءة x-forwarded-for المباشرة (أقصى اليسار = الأقل ثقة
 * وقابل للانتحال) بـ getIP الموحد من lib/auth/ip.ts (سياسة الوكيل الموثوق).
 * يُشغَّل مرة واحدة ضمن إصلاحات v3.3.6؛ يبقى مرجعاً قابل لإعادة التشغيل بأمان
 * (idempotent — لا يجد النمط القديم فيمرر بلا تعديل).
 */
import { readFileSync, writeFileSync } from "node:fs";

const FILES = [
  "src/app/api/reports/manage/route.ts",
  "src/app/api/blackmail/manage/route.ts",
  "src/app/api/blackmail/report/route.ts",
  "src/app/api/blackmail/track/route.ts",
  "src/app/api/blackmail/assistance/route.ts",
  "src/app/api/blackmail/evidence/[id]/route.ts",
  "src/app/api/blackmail/evidence/route.ts",
  "src/app/api/scan/url/route.ts",
  "src/app/api/ai/detect/route.ts",
  "src/app/api/ai/assess/route.ts",
  "src/app/api/ai/guide/route.ts",
  "src/app/api/ai/chat/route.ts",
  "src/app/api/ai/blackmail/route.ts",
  "src/app/api/ai/threat-intel/route.ts",
  "src/app/api/ai/incident-plan/route.ts",
  "src/app/api/ai/analysis/route.ts",
];

const PATTERNS = [
  // الاستدعاء المباشر داخل سطر const ip = ...
  [/const ip = (\w+)\.headers\.get\("x-forwarded-for"\)\?\.split\(","\)\[0\]\?\.trim\(\) \|\| "unknown";/g,
   "const ip = getIP($1);"],
  // دالة clientIp() المحلية في مسارات الإدارة
  [/function clientIp\(req: NextRequest\): string \{\n  return req\.headers\.get\("x-forwarded-for"\)\?\.split\(","\)\[0\]\?\.trim\(\) \|\| "unknown";\n\}/g,
   "function clientIp(req: NextRequest): string {\n  // سياسة الوكيل الموثوق الموحدة — بلا ثقة بأي ترويسة غير موثوقة\n  return getIP(req);\n}"],
];

let totalReplaced = 0;
for (const file of FILES) {
  let s;
  try {
    s = readFileSync(file, "utf8");
  } catch {
    console.log(`  !! ملف غير موجود: ${file}`);
    continue;
  }
  const before = s;
  let count = 0;
  for (const [re, replacement] of PATTERNS) {
    s = s.replace(re, (...args) => {
      count++;
      return typeof args[0] === "string" && re.global
        ? replacement.replace(/\$(\d)/g, (_, n) => args[Number(n)])
        : replacement;
    });
  }
  if (count === 0) {
    console.log(`  = ${file}: بلا تغيير (مُصلَح سابقاً أو بلا نمط)`);
    continue;
  }
  if (count > 0 && s.includes("getIP") && !s.includes('from "@/lib/auth/ip"')) {
    // إدراج الاستيراد بعد آخر سطر import في رأس الملف
    const lines = s.split("\n");
    let lastImport = -1;
    for (let i = 0; i < Math.min(30, lines.length); i++) {
      if (/^import /.test(lines[i])) lastImport = i;
    }
    lines.splice(lastImport + 1, 0, 'import { getIP } from "@/lib/auth/ip";');
    s = lines.join("\n");
  }
  writeFileSync(file, s);
  totalReplaced += count;
  console.log(`  ✓ ${file}: ${count} موضع`);
}
console.log(`الإجمالي: ${totalReplaced} موضعاً استُبدل`);
