#!/usr/bin/env bun
/**
 * إسناد المالك — CLI خاص يعمل على الخادم حصراً (v3.3.9).
 * الاستدعاء: عبر scripts/owner-setup.sh (تطبيق كلمتي المرور بإدخال مخفي)
 * — لا كلمة مرور تمر argv ولا بيئة ولا سجل ولا ملف.
 * القواعد:
 * - مرة واحدة حصراً: إن وُجد حساب مالك يُرفض الأمر نهائياً (fail-closed).
 *   فتح الإسناد من جديد يتطلب الاستعادة المتعمدة الموثقة (scripts/owner-recovery.sh).
 * - لا كلمة افتراضية ولا قيمة صلبة — الكلمة يختارها المالك ويكتبها بنفسه.
 * - السياسة أصرم من المستخدمين: 12+ محرفاً وفئتان على الأقل.
 * - لا شيء سري يُطبع: النجاح رسالة عامة، والكلمة تعيش hash Argon2id حصراً.
 */
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { checkOwnerPasswordPolicy, ownerAudit } from "@/lib/auth/owner-auth";
import { readFileSync } from "node:fs";

async function main() {
  const existing = await db.ownerAccount.findFirst({ select: { id: true } });
  if (existing) {
    console.error("✗ حساب المالك مُسند مسبقاً — الإعداد معطل نهائياً (الاستعادة: scripts/owner-recovery.sh)");
    process.exit(1);
  }

  // سطران من stdin عبر الـ wrapper: (1) كلمة المرور (2) التأكيد — لا argv ولا بيئة
  const input = readFileSync(0, "utf8").split(/\r?\n/);
  const password = input[0] ?? "";
  const confirm = input[1] ?? "";

  if (!password || password !== confirm) {
    console.error("✗ كلمة المرور وتأكيدها غير متطابقين — أُلغي الإسناد");
    process.exit(1);
  }

  const policy = checkOwnerPasswordPolicy(password);
  if (!policy.ok) {
    console.error(`✗ ${policy.error} — أُلغي الإسناد`);
    process.exit(1);
  }

  const passwordHash = await hashPassword(password);
  const account = await db.ownerAccount.create({ data: { passwordHash, label: "المالك" } });
  await ownerAudit({ action: "owner-setup", meta: { note: "cli-bootstrap", accountId: account.id } });

  console.log("✓ أُسند حساب المالك بنجاح — بوابة الدخول: خمس نقرات متتالية على شعار درعك ثم إدخال الكلمة");
  console.log("  ملاحظة أمنية: لا تشارك الكلمة مع أي أحد؛ تغييرها لاحقاً من لوحة المالك يبطل كل الجلسات السابقة.");
  await db.$disconnect();
}

main().catch((err) => {
  console.error("✗ فشل الإسناد:", err instanceof Error ? err.message : err);
  process.exit(1);
});
