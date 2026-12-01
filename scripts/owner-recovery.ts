#!/usr/bin/env bun
/**
 * استعادة وصول المالك — إجراء خادمي متعمد وموثق حصراً (v3.3.9).
 * يُستدعى عبر scripts/owner-recovery.sh (بعد --confirm وعبارة تأكيد مكتوبة).
 * الأثر: حذف حساب المالك (جلساته تبطل سكباً بالعلاقة Cascade) وإعادة فتح
 * الإسناد عبر scripts/owner-setup.sh. الحذف موثق في OwnerAuditLog بلا أسرار.
 */
import { db } from "@/lib/db";
import { ownerAudit } from "@/lib/auth/owner-auth";
import { disableOwnerMfa } from "@/lib/auth/owner-mfa";

async function main() {
  const account = await db.ownerAccount.findFirst({ select: { id: true } });
  if (!account) {
    console.log("لا حساب مالك مُسنداً — الإسناد مفتوح: bash scripts/owner-setup.sh");
    await db.$disconnect();
    return;
  }
  if (process.argv.includes("--reset-mfa")) {
    await disableOwnerMfa(account.id);
    await ownerAudit({ action: "owner-mfa-recovery", meta: { note: "factor-reset-by-operator", sessionsRevoked: "all" } });
    console.log("✓ أُعيد ضبط عامل التحقق وأُبطلت الجلسات — الحساب وكلمة المرور محفوظان. سجّل الدخول وفعّل عاملاً جديداً.");
    await db.$disconnect();
    return;
  }
  await db.ownerAccount.delete({ where: { id: account.id } });
  await ownerAudit({ action: "owner-recovery", ok: false, meta: { note: "account-reset-by-operator" } });
  console.log("✓ حُذف حساب المالك وأُبطلت كل جلساته — أُعيد فتح الإسناد");
  console.log("  الخطوة التالية الإلزامية: bash scripts/owner-setup.sh (بكلمة جديدة يختارها المالك)");
  await db.$disconnect();
}

main().catch((err) => {
  console.error("✗ فشلت الاستعادة:", err instanceof Error ? err.message : err);
  process.exit(1);
});
