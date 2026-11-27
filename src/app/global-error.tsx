"use client";

import { useEffect } from "react";

/**
 * حدّ الأخطاء الجذري — آخر خط دفاع عند انهيار الإطار نفسه.
 * يجب أن يحوي <html> و <body> لأنه يستبدل التخطيط كاملاً.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[درعك] خطأ جذري:", error);
  }, [error]);

  return (
    <html lang="ar" dir="rtl">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#090b10",
          color: "#f1f1f1",
          fontFamily: "system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif",
          padding: "24px",
          textAlign: "center",
        }}
      >
        <div style={{ maxWidth: 420 }}>
          <div style={{ fontSize: 56, marginBottom: 12 }} aria-hidden>
            🛡️
          </div>
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 8px" }}>
            واجهة درعك توقفت عن الاستجابة
          </h1>
          <p style={{ color: "#9299a6", lineHeight: 1.8, margin: "0 0 24px" }}>
            حدث عطل مؤقت. بياناتك وفحوصاتك محفوظة على جهازك.
            اضغط الزر أدناه لإعادة تحميل التطبيق من جديد.
          </p>
          <button
            onClick={reset}
            style={{
              background: "#c9a34a",
              color: "#0a0c10",
              border: "none",
              borderRadius: 12,
              padding: "12px 32px",
              fontSize: 16,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            إعادة تحميل التطبيق
          </button>
        </div>
      </body>
    </html>
  );
}
