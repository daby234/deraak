/**
 * محدد معدل الطلبات في الذاكرة — نافذة منزلقة لكل IP.
 * يحمي محرك الفحص من الإفراط ويخفض الضغط على المصادر الخارجية.
 */

interface Bucket {
  minute: number[]; // طوابع زمنية خلال آخر دقيقة
  hour: number[];   // طوابع زمنية خلال آخر ساعة
}

const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

function sweep() {
  const now = Date.now();
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, b] of buckets) {
    b.minute = b.minute.filter((t) => now - t < 60_000);
    b.hour = b.hour.filter((t) => now - t < 3_600_000);
    if (b.minute.length === 0 && b.hour.length === 0) buckets.delete(k);
  }
}

export interface RateVerdict {
  allowed: boolean;
  retryAfterSec?: number;
}

/**
 * حدود محرك الفحص الشامل: 8 فحوصات/دقيقة و50 فحصاً/ساعة لكل IP.
 */
export function checkScanRate(ip: string): RateVerdict {
  sweep();
  const now = Date.now();
  const b = buckets.get(ip) ?? { minute: [], hour: [] };

  b.minute = b.minute.filter((t) => now - t < 60_000);
  b.hour = b.hour.filter((t) => now - t < 3_600_000);

  if (b.minute.length >= 8) {
    return { allowed: false, retryAfterSec: Math.ceil((60_000 - (now - b.minute[0])) / 1000) };
  }
  if (b.hour.length >= 50) {
    return { allowed: false, retryAfterSec: Math.ceil((3_600_000 - (now - b.hour[0])) / 1000) };
  }

  b.minute.push(now);
  b.hour.push(now);
  buckets.set(ip, b);
  return { allowed: true };
}
