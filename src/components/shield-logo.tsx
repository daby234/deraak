import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * شعار GHOST PROTOCOL — شبح هندسي أبيض تكتيكي.
 * مظلة شبح بزوايا حادة وذيل مقصوص، حلقة HUD مقطعية، وقناع كحلي بعينين.
 * هوية كحلية-بيضاء بحتة بلا ذهب.
 * يُستخدم في الترويسة والهيرو والتذييل بأي حجم عبر className
 * (الاسم التاريخي CyberShieldLogo محفوظ فلا انكسار في أي مستورد).
 */
export function CyberShieldLogo({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  const grad = `gp-white-${id}`;
  const gradSoft = `gp-soft-${id}`;
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      role="img"
      aria-label="شعار GHOST PROTOCOL — شبح هندسي أبيض"
      className={cn("shrink-0", className)}
    >
      <defs>
        <linearGradient id={grad} x1="24" y1="4" x2="24" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="0.6" stopColor="#D9E4F7" />
          <stop offset="1" stopColor="#9AACC7" />
        </linearGradient>
        <linearGradient id={gradSoft} x1="24" y1="6" x2="24" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F4F7FF" stopOpacity="0.16" />
          <stop offset="1" stopColor="#F4F7FF" stopOpacity="0.04" />
        </linearGradient>
      </defs>

      {/* حلقة HUD مقطعية — قوسان متقابلان حول الشبح */}
      <path d="M41 14 A19 19 0 0 1 41 34" stroke={`url(#${grad})`} strokeWidth="1.4" strokeLinecap="round" opacity="0.5" />
      <path d="M7 34 A19 19 0 0 1 7 14" stroke={`url(#${grad})`} strokeWidth="1.4" strokeLinecap="round" opacity="0.5" />

      {/* جسم الشبح — مظلة بزوايا حادة وذيل مقصوص */}
      <path
        d="M24 6 L36 11 V25 L33.5 38.5 L29.5 33.5 L24 40 L18.5 33.5 L14.5 38.5 L12 25 V11 Z"
        fill={`url(#${gradSoft})`}
        stroke={`url(#${grad})`}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />

      {/* عينا القناع الكحليتان */}
      <path d="M18.5 20.5 L22.5 22.5 L18.5 24.5 Z" fill="#050C1C" />
      <path d="M29.5 20.5 L25.5 22.5 L29.5 24.5 Z" fill="#050C1C" />

      {/* خط مسح داخلي شعري */}
      <path d="M15 29 H33" stroke="#F4F7FF" strokeWidth="0.9" opacity="0.45" />
    </svg>
  );
}
