"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useShell } from "./shell-context";
import type { ViewId } from "./nav-config";

/**
 * غلاف المشاة — يُبقي المحتوى مركّباً دائماً (حتى لا يفقد المستخدم
 * مدخلاته أو محادثاته عند التنقل) ويعرض المشاة النشطة فقط.
 * inert يمنع التركيز والتفاعل مع المشاة المخفية دون حذفها من DOM.
 */
export function SectionView({
  view,
  anchorId,
  children,
  className,
}: {
  view: ViewId;
  anchorId?: string;
  children: ReactNode;
  className?: string;
}) {
  const { activeView } = useShell();
  const active = activeView === view;
  return (
    <div
      id={anchorId}
      aria-hidden={!active}
      inert={!active}
      className={cn(
        active ? "view-enter block" : "hidden",
        "min-w-0",
        className
      )}
    >
      {children}
    </div>
  );
}
