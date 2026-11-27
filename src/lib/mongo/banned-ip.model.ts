import mongoose, { Schema, model, models } from 'mongoose';

const BannedIPSchema = new Schema({
  ip: { type: String, required: true, unique: true },
  reason: { type: String, default: 'Admin Ban' },
  bannedAt: { type: Date, default: Date.now },
  expiresAt: { type: Date } // اختياري للحظر المؤقت
}, { timestamps: true });

// تجنب إعادة التعريف عند إعادة التحميل في بيئة التطوير
export const BannedIP = models.BannedIP || model('BannedIP', BannedIPSchema);
