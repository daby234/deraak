"use client";

import { createContext, useContext } from "react";
import type { ViewId } from "./nav-config";

/**
 * سياق الـ Shell — يدير المشاة النشطة والتنقل.
 * تبقى كل الأقسام مركّبة دائماً في DOM (صفر فقدان حالة)؛
 * الـ Shell يتحكم بالإظهار فقط عبر SectionView.
 *
 * منذ v3.3.6: أُزيلت بروتوكولات الفتح المخفي من العميل نهائياً — رؤية اللوحات
 * الإشرافية (#admin و#abuse-admin) مشتقة من الخادم حصراً عبر /api/me/role
 * (دور صريح + تحقق بخطوتين مفعّل)، والإذن الحقيقي يُتحقق خادمياً في كل مسار.
 */
export interface ShellContextValue {
  activeView: ViewId;
  navigate: (view: ViewId) => void;
}

export const ShellContext = createContext<ShellContextValue | null>(null);

export function useShell(): ShellContextValue {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error("useShell must be used within AppShell");
  return ctx;
}
