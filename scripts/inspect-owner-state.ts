// @ts-nocheck
// عارض حالة المالك — قراءة فقط (لا كتابة، لا أسرار تُطبع: بادئة hash فقط)
// سكربت CLI مستقل تحت bun مباشرة (bun:sqlite مدمج) — ليس جزء بناء Next.
import { Database } from "bun:sqlite";
const db = new Database("/home/z/my-project/db/custom.db", { readonly: true });

const acc = db
  .query(
    "SELECT id, label, createdAt, updatedAt, substr(passwordHash,1,10) AS hashPrefix, length(passwordHash) AS hashLen FROM OwnerAccount",
  )
  .all();
console.log("OwnerAccount:", JSON.stringify(acc, null, 2));

const sessions = db
  .query("SELECT id, createdAt, expiresAt, revokedAt FROM OwnerSession")
  .all();
console.log(`OwnerSession (${sessions.length}):`);
for (const s of sessions) console.log(` - ${s.id} أُنشئت ${s.createdAt} تنتهي ${s.expiresAt} ملغاة=${s.revokedAt ?? "لا"}`);

const logs = db
  .query("SELECT action, ok, createdAt FROM OwnerAuditLog ORDER BY createdAt DESC LIMIT 15")
  .all();
console.log(`OwnerAuditLog (الأحدث ${logs.length}):`);
for (const l of logs) console.log(` - ${l.action} ok=${l.ok} @ ${l.createdAt}`);
db.close();
