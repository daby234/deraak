/**
 * مرآة MongoDB الاختيارية لحظر عناوين IP — عبر نموذج BannedIP المقدم من المستخدم.
 *
 * الواقع في هذه البيئة (مُتحقق بالتجربة الفعلية): لا ثنائيات mongod، لا منفذ 27017،
 * لا MONGODB_URI — ومحاولة الاتصال رُفضت ECONNREFUSED. لذا هذه الطبقة خاملة تماماً
 * بغير MONGODB_URI: لا اتصال، ولا تحميل لمكتبة mongoose وقت التشغيل (استيراد ديناميكي
 * محروس)، ولا تؤثر أبداً على الفرض الحي (Prisma + SQLite). وعند ضبط MONGODB_URI في
 * نشر لديه MongoDB فعلاً تُكتب المرآة تلقائياً مع كل حظر/رفع.
 *
 * الخصوصية: حقل ip في النموذج نكتب فيه بصمة HMAC للعنوان — لا العنوان الخام أبداً
 * (قانون المشروع الموثق في docs/AUTH-SETUP.md: لا IP نصاً في أي مخزن).
 */
import type { Model } from "mongoose";

export function mongoConfigured(): boolean {
  return Boolean(process.env.MONGODB_URI);
}

type BannedIPDoc = {
  ip: string;
  reason?: string;
  bannedAt?: Date;
  expiresAt?: Date | null;
};

let connectPromise: Promise<unknown> | null = null;

async function getBannedIPModel(): Promise<Model<BannedIPDoc> | null> {
  if (!mongoConfigured()) return null;
  try {
    const mongoose = (await import("mongoose")).default;
    if (mongoose.connection.readyState !== 1) {
      if (!connectPromise) {
        connectPromise = mongoose
          .connect(process.env.MONGODB_URI!, { serverSelectionTimeoutMS: 3_000 }) // لا تتعليق على نشر بلا خادم
          .catch((err) => {
            connectPromise = null; // اسمح بمحاولة لاحقة بعد فشل عابر
            throw err;
          });
      }
      await connectPromise;
    }
    const mod = await import("./banned-ip.model");
    return mod.BannedIP as Model<BannedIPDoc>;
  } catch (err) {
    console.error(
      "مرآة MongoDB غير متاحة — الفرض الحي يبقى على Prisma+SQLite:",
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

/** كتابة/تجديد حظر في المرآة — فشلها يُسجَّل ولا يُفشل الفرض الحي أبداً */
export async function mirrorBan(ipHashValue: string, reason: string, expiresAt: Date | null): Promise<boolean> {
  const BannedIP = await getBannedIPModel();
  if (!BannedIP) return false;
  try {
    await BannedIP.findOneAndUpdate(
      { ip: ipHashValue },
      { ip: ipHashValue, reason, bannedAt: new Date(), expiresAt: expiresAt ?? undefined },
      { upsert: true }
    );
    return true;
  } catch (err) {
    console.error("mirrorBan فشل (غير مؤثر):", err instanceof Error ? err.message : err);
    return false;
  }
}

/** رفع حظر من المرآة — فشلها يُسجَّل ولا يُفشل الفرض الحي أبداً */
export async function mirrorUnban(ipHashValue: string): Promise<boolean> {
  const BannedIP = await getBannedIPModel();
  if (!BannedIP) return false;
  try {
    await BannedIP.deleteOne({ ip: ipHashValue });
    return true;
  } catch (err) {
    console.error("mirrorUnban فشل (غير مؤثر):", err instanceof Error ? err.message : err);
    return false;
  }
}
