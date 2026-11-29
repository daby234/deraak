"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useOnline } from "@/components/shell/use-online";
import { APP_VERSION } from "@/lib/version";

interface StatsData {
  totalChecks: number;
  reportsTotal: number;
  verdictCounts: Record<string, number>;
}
/* ===== الطرفية — DERAAK OS: عرض محلي آمن بلا أي تنفيذ فعلي ===== */

type TermKind = "boot" | "cmd" | "ok" | "info" | "err";
interface TermLine {
  text: string;
  kind: TermKind;
}

const BOOT_LINES: TermLine[] = [
  { text: "DERAAK OS", kind: "boot" },
  { text: "> Initializing interface...", kind: "boot" },
  { text: "> Loading security modules...", kind: "boot" },
  { text: "> Checking system status...", kind: "boot" },
];

const TERM_HELP: TermLine[] = [
  { text: "الأوامر المتاحة:", kind: "info" },
  { text: "  help     عرض هذه القائمة", kind: "ok" },
  { text: "  status   حالة النظام الفعلية (الاتصال، الإصدار، الفحوصات، البلاغات)", kind: "ok" },
  { text: "  version  إصدار الواجهة المعروضة", kind: "ok" },
  { text: "  clear    تفريغ الشاشة", kind: "ok" },
];

function GhostTerminal({
  stats,
  statsLoading,
  online,
}: {
  stats?: StatsData;
  statsLoading: boolean;
  online: boolean;
}) {
  const [lines, setLines] = useState<TermLine[]>([]);
  const [input, setInput] = useState("");
  const [booted, setBooted] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  // تسلسل الإقلاع — فوري كلياً مع تقليل الحركة
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      // بلا حركة: سطور الإقلاع تُطبع دفعة واحدة — خارج المزامنة إرضاءً لقاعدة اللينت
      const t = window.setTimeout(() => {
        setLines(BOOT_LINES);
        setBooted(true);
      }, 0);
      return () => window.clearTimeout(t);
    }
    const timers: number[] = [];
    BOOT_LINES.forEach((l, i) => {
      timers.push(
        window.setTimeout(() => {
          setLines((prev) => [...prev, l]);
          if (i === BOOT_LINES.length - 1) setBooted(true);
        }, 350 * (i + 1))
      );
    });
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  // التمرير داخل الطرفية حصراً — لا يزاحم تمرير الصفحة
  useEffect(() => {
    const box = bodyRef.current;
    if (!box) return;
    box.scrollTo({ top: box.scrollHeight });
  }, [lines]);

  /** أوامر محلية معلوماتية فقط — تقرأ بيانات حقيقية ولا تنفذ أي شيء */
  function runCommand(raw: string) {
    const cmd = raw.trim().toLowerCase();
    const echo: TermLine = { text: `root@deraak:~$ ${raw}`, kind: "cmd" };
    if (!cmd) return;
    if (cmd === "help") {
      setLines((prev) => [...prev, echo, ...TERM_HELP]);
      return;
    }
    if (cmd === "clear") {
      setLines(BOOT_LINES);
      return;
    }
    if (cmd === "version") {
      setLines((prev) => [
        ...prev,
        echo,
        { text: `DERAAK ${APP_VERSION} — واجهة العرض الحالية`, kind: "ok" },
      ]);
      return;
    }
    if (cmd === "status") {
      setLines((prev) => [
        ...prev,
        echo,
        { text: `  network   : ${online ? "متصل" : "مقطوع"}`, kind: online ? "ok" : "err" },
        { text: `  build     : ${APP_VERSION}`, kind: "ok" },
        {
          text: `  checks    : ${statsLoading ? "يقيس…" : stats ? `${stats.totalChecks.toLocaleString("ar-EG")} فحص مسجل` : "غير متاح"}`,
          kind: "info",
        },
        {
          text: `  reports   : ${statsLoading ? "يقيس…" : stats ? `${stats.reportsTotal.toLocaleString("ar-EG")} بلاغ مجتمعي` : "غير متاح"}`,
          kind: "info",
        },
        { text: "  طبيعة النظام: واجهة عرض محلية — لا تنفيذ على الخادم", kind: "info" },
      ]);
      return;
    }
    setLines((prev) => [
      ...prev,
      echo,
      { text: `أمر غير معروف: ${cmd} — اكتب help لعرض الأوامر المتاحة`, kind: "err" },
    ]);
  }

  const KIND_CLASS: Record<TermKind, string> = {
    boot: "text-muted-foreground",
    cmd: "text-foreground",
    ok: "text-slate-300",
    info: "text-muted-foreground",
    err: "text-red-300",
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-[#0B1629]/85 shadow-[0_18px_50px_-24px_rgb(0_0_0/62%)]">
      {/* شريط العنوان — نقاط النافذة الثلاث + الاسم */}
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5" dir="ltr">
        <span className="flex items-center gap-1.5" aria-hidden>
          <span className="size-2.5 rounded-full bg-red-400/70" />
          <span className="size-2.5 rounded-full bg-amber-400/70" />
          <span className="size-2.5 rounded-full bg-emerald-400/70" />
        </span>
        <span className="font-mono text-[10px] font-bold tracking-[0.25em] text-muted-foreground">
          DERAAK OS — TERMINAL
        </span>
        <span className="size-2.5" aria-hidden />
      </div>

      {/* الجسم — سجل الأسطر + الإدخال */}
      <div
        ref={bodyRef}
        className="custom-scrollbar h-44 overflow-y-auto px-4 py-3 font-mono text-[12px] leading-relaxed"
        dir="ltr"
        aria-live="polite"
        aria-label="طرفية عرض محلية — أوامر معلوماتية فقط"
      >
        {lines.map((l, i) => (
          <p key={i} className={`whitespace-pre-wrap ${KIND_CLASS[l.kind]}`}>{l.text}</p>
        ))}
        {booted && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runCommand(input);
              setInput("");
            }}
            className="mt-1 flex items-center gap-2"
          >
            <span className="shrink-0 font-mono font-bold text-foreground" aria-hidden>
              root@deraak:~$
            </span>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              aria-label="إدخال أوامر الطرفية المحلية — help أو status أو version أو clear"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 border-none bg-transparent font-mono text-[12px] text-foreground outline-none placeholder:text-muted-foreground/50"
              placeholder="اكتب help ثم Enter"
            />
            <span className="terminal-caret shrink-0 font-mono text-foreground" aria-hidden>
              ▊
            </span>
          </form>
        )}
      </div>
      <p className="border-t border-border px-4 py-2 text-[10px] leading-relaxed text-muted-foreground">
        طرفية عرض محلية بأوامر معلوماتية فقط — لا تنفذ أي أمر على الخادم، وstatus يقرأ أرقام المنصة الحقيقية.
      </p>
    </div>
  );
}


export function SystemTerminal() {
  const online=useOnline();
  const {data:stats,isLoading:statsLoading}=useQuery<StatsData>({
    queryKey:["stats"],
    queryFn:async()=>{const res=await fetch("/api/stats");if(!res.ok)throw new Error("تعذر جلب الإحصائيات");return res.json()}
  });
  return <GhostTerminal stats={stats} statsLoading={statsLoading} online={online}/>;
}
