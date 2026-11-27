/**
 * بيانات اعتماد الحذف الذاتي على جهاز المُبلِّغ — راحة الاستخدام نفسه (same-browser).
 *
 * تحذير صريح معروض في الواجهة: أي شخص يصل إلى متصفح/ملف الجهاز نفسه يصل إلى
 * هذه البيانات ويستطيع إدارة البلاغات المرتبطة بها. التخزين المحلي ليس دليلاً
 * على الملكية — الخادم يتحقق من الرمز في كل عملية.
 * الإزالة متاحة من «إدارة بلاغاتي» (لكل عنصر أو دفعة واحدة) بعد نجاح العملية
 * أو متى شاء المستخدم — لا يُمسح أي شيء تلقائياً دون نجاح مؤكد من الخادم.
 */

export interface StoredReportCred {
  type: "blackmail" | "public";
  reference: string;
  pin: string;
  createdAt: string;
}

const KEY = "deraak:my-reports";

export function listStoredCreds(): StoredReportCred[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredReportCred[];
    return Array.isArray(parsed) ? parsed.filter((e) => e?.reference && e?.pin && e?.type) : [];
  } catch {
    return [];
  }
}

export function addStoredCred(entry: StoredReportCred): void {
  try {
    const rest = listStoredCreds().filter((e) => !(e.reference === entry.reference && e.type === entry.type));
    window.localStorage.setItem(KEY, JSON.stringify([entry, ...rest].slice(0, 50)));
  } catch {
    /* التخزين المحجوب — الرمز بيد المستخدم يدوياً */
  }
  // إشعار الواجهات المفتوحة (لوحات الإدارة المركّبة دائماً) بتحديث قوائمها
  try {
    window.dispatchEvent(new CustomEvent("deraak:my-reports-add"));
  } catch {
    /* تجاهل */
  }
}

export function removeStoredCred(reference: string, type: StoredReportCred["type"]): void {
  try {
    window.localStorage.setItem(
      KEY,
      JSON.stringify(listStoredCreds().filter((e) => !(e.reference === reference && e.type === type)))
    );
  } catch {
    /* تجاهل */
  }
}

export function clearStoredCreds(type?: StoredReportCred["type"]): void {
  try {
    if (!type) {
      window.localStorage.removeItem(KEY);
      return;
    }
    window.localStorage.setItem(KEY, JSON.stringify(listStoredCreds().filter((e) => e.type !== type)));
  } catch {
    /* تجاهل */
  }
}
