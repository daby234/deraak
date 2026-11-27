/**
 * جسر الربط بين قسم CYBER AI ومركز مكافحة الابتزاز — من جانب العميل فقط.
 * التعبئة المسبقة لنموذج البلاغ تُحفظ في sessionStorage (تنتهي بإغلاق التبويب
 * ولا تُرسل لأي خادم)، والتنقل عبر حدث DOM داخلي — بلا تغيير في أي سلوك قائم.
 */

export const PREFILL_KEY = "deraak-ai-report-prefill";
export const NAV_EVENT = "deraak:nav";

export interface ReportPrefill {
  category?: string;
  platform?: string;
  description: string;
  suspectHint?: string;
  source: string;
}

export function saveReportPrefill(data: ReportPrefill) {
  try {
    sessionStorage.setItem(PREFILL_KEY, JSON.stringify(data));
  } catch {
    /* وضع خاص بالمتصفح */
  }
}

export function consumeReportPrefill(): ReportPrefill | null {
  try {
    const raw = sessionStorage.getItem(PREFILL_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PREFILL_KEY);
    const parsed = JSON.parse(raw) as ReportPrefill;
    return parsed && typeof parsed.description === "string" ? parsed : null;
  } catch {
    return null;
  }
}

/** تنقل داخل الصفحة لقسم آخر (مع تبويب اختياري) — الأقسام تستمع لهذا الحدث */
export function navigateToSection(section: "blackmail" | "check" | "reports", tab?: string) {
  window.dispatchEvent(new CustomEvent(NAV_EVENT, { detail: { section, tab } }));
  const target = document.getElementById(section);
  target?.scrollIntoView({ behavior: "smooth", block: "start" });
}
