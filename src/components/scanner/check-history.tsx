"use client";

import { History, Trash2 } from "lucide-react";
import { VERDICT_META, KIND_LABELS } from "@/lib/constants";
import type { ScanKind, Verdict } from "@/lib/scanner";

export interface HistoryItem {
  kind: ScanKind;
  value: string;
  verdict: Verdict;
  score: number;
  at: number;
}

const HISTORY_KEY = "deraak-history-v1";
const MAX_ITEMS = 20;

export function loadHistory(): HistoryItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as HistoryItem[];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_ITEMS) : [];
  } catch {
    return [];
  }
}

export function pushHistory(item: HistoryItem): HistoryItem[] {
  const next = [item, ...loadHistory().filter((h) => !(h.kind === item.kind && h.value === item.value))].slice(
    0,
    MAX_ITEMS
  );
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    /* التخزين ممتلئ أو محجوب — نتجاهل بهدوء */
  }
  return next;
}

export function clearHistory(): void {
  try {
    window.localStorage.removeItem(HISTORY_KEY);
  } catch {
    /* تجاهل */
  }
}

export function CheckHistory({
  items,
  onPick,
  onClear,
}: {
  items: HistoryItem[];
  onPick: (item: HistoryItem) => void;
  onClear: () => void;
}) {
  if (items.length === 0) return null;

  return (
    <div className="mt-4 rounded-xl border border-border bg-card/70 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          <History className="size-4 text-primary" aria-hidden />
          آخر فحوصاتك
          <span className="text-xs font-medium text-muted-foreground">
            (التفاصيل على جهازك حصراً — نسخة الخادم منقّاة 🔒 v3.4.6)
          </span>
        </h3>
        <button
          type="button"
          onClick={onClear}
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-muted-foreground transition-colors hover:bg-red-500/10 hover:text-red-400"
          aria-label="مسح سجل الفحوصات"
        >
          <Trash2 className="size-3.5" aria-hidden />
          مسح
        </button>
      </div>
      <ul className="custom-scrollbar max-h-44 space-y-1.5 overflow-y-auto pl-1">
        {items.map((h, i) => {
          const meta = VERDICT_META[h.verdict];
          return (
            <li key={`${h.at}-${i}`}>
              <button
                type="button"
                onClick={() => onPick(h)}
                className="flex w-full items-center gap-2 rounded-lg border border-border/60 bg-background/40 px-3 py-2 text-right transition-colors hover:border-primary/40"
                title="اضغط لإعادة فحصه"
              >
                <span className={`size-2.5 shrink-0 rounded-full ${meta.barClassName}`} aria-hidden />
                <span dir="auto" className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground/90">
                  {h.value}
                </span>
                <span className="shrink-0 text-[11px] text-muted-foreground">{KIND_LABELS[h.kind]}</span>
                <span className={`shrink-0 text-[11px] font-extrabold ${meta.textClassName}`} dir="ltr">
                  {h.score}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
