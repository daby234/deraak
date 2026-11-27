"use client";

/**
 * مفتاح الخزانة — جانب المتصفح فقط.
 * مفتاح عشوائي 256 بت يولَّد مرة واحدة لكل جهاز ولا يُرسل إلا في ترويسة
 * للتحقق الفوري (hash) — الخادم لا يخزّنه، ولا يوجد أي عنوان عام للأدلة.
 *
 * حدود صدقية مُعلَنة في الواجهة: هذا تحكم وصول بالجهاز وليس تشفيراً تخزينياً
 * كاملاً؛ النسخة الرسمية تشفّر كل ملف AES-256-GCM بمفتاح لا يغادر الضحية.
 */

const STORAGE_KEY = "deraak_ab_vault_key_v1";

function randomHex(): string {
  const bytes = new Uint8Array(32);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** يُعيد مفتاح الجهاز — يولّده إن لم يوجد (الجلسة الأولى للخزانة) */
export function getVaultKey(): string {
  try {
    let k = localStorage.getItem(STORAGE_KEY);
    if (!k || !/^[a-f0-9]{64}$/i.test(k)) {
      k = randomHex();
      localStorage.setItem(STORAGE_KEY, k);
    }
    return k;
  } catch {
    return randomHex(); // وضع التصفح الخاص — مفتاح مؤقت للجلسة فقط
  }
}

/** توليد مفتاح جديد — الأدلة القديمة تصبح غير قابلة للوصول نهائياً (قرار واعٍ مُعلن) */
export function regenerateVaultKey(): string {
  const k = randomHex();
  try {
    localStorage.setItem(STORAGE_KEY, k);
  } catch {
    /* التصفح الخاص — لا تخزين */
  }
  return k;
}

/** عرض مقنَّع للمفتاح في الواجهة: ab12…9f3e */
export function maskKey(key: string): string {
  return key ? `${key.slice(0, 4)}…${key.slice(-4)}` : "—";
}
