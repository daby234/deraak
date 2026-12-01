"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ClipboardPaste,
  Link2,
  Loader2,
  MessageSquareText,
  Phone,
  ScanSearch,
  Sparkles,
} from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { ResultPanel } from "@/components/scanner/result-panel";
import {
  CheckHistory,
  clearHistory as clearHistoryStorage,
  loadHistory,
  pushHistory,
  type HistoryItem,
} from "@/components/scanner/check-history";
import type { ScanKind, ScanResult } from "@/lib/scanner";
import { SAMPLES } from "@/lib/constants";
import { getClientId } from "@/lib/client-id";

const KINDS: Array<{
  value: ScanKind;
  label: string;
  hint: string;
  icon: typeof Link2;
}> = [
  { value: "url", label: "رابط أو صفحة", hint: "الصق الرابط المشبوه هنا…", icon: Link2 },
  { value: "phone", label: "رقم هاتف", hint: "مثال: +9665XXXXXXXX أو 05XXXXXXXX", icon: Phone },
  { value: "message", label: "نص رسالة", hint: "الصق نص الرسالة (SMS / واتساب) كاملاً…", icon: MessageSquareText },
];

export function CheckerTabs() {
  const [kind, setKind] = useState<ScanKind>("url");
  const [values, setValues] = useState<Record<ScanKind, string>>({
    url: "",
    phone: "",
    message: "",
  });
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [resultKind, setResultKind] = useState<ScanKind>("url");
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const queryClient = useQueryClient();

  // تحميل السجل بعد التركيب فقط لتجنب اختلاف الترطيب —
  // ندمج سجل قاعدة بيانات درعك (المرتبط بالمعرّف المجهول لهذا المتصفح) مع المحلي
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
    setHistory(loadHistory());
    const cid = getClientId();
    if (!cid) return;
    fetch(`/api/checks?cid=${encodeURIComponent(cid)}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { checks?: HistoryItem[] } | null) => {
        const serverChecks = data?.checks;
        if (controller.signal.aborted || !serverChecks?.length) return;
        setHistory((prev) => {
          const seen = new Set(prev.map((h) => `${h.kind}:${h.value}`));
          const merged = [...serverChecks.filter((s) => !seen.has(`${s.kind}:${s.value}`)), ...prev];
          return merged.slice(0, 20);
        });
      })
      .catch(() => {
        /* الخادم متقطع — السجل المحلي يكفي */
      });
    }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, []);

  // تحديث فوري لقائمة السجل إذا مُسح من صفحة الإعدادات — إضافة لا تغيّر أي سلوك قائم
  useEffect(() => {
    const onCleared = () => setHistory([]);
    window.addEventListener("deraak:history-cleared", onCleared);
    return () => window.removeEventListener("deraak:history-cleared", onCleared);
  }, []);

  // البحث الفوري في الشريط العلوي — يعبّئ الحقل المناسب تلقائياً حسب نوع الإدخال
  useEffect(() => {
    function onPrefill(e: Event) {
      const detail = (e as CustomEvent<{ kind?: string; value?: string }>).detail;
      if (!detail?.value) return;
      const k: ScanKind =
        detail.kind === "url" || detail.kind === "phone" ? detail.kind : "message";
      setKind(k);
      setValues((prev) => ({ ...prev, [k]: detail.value as string }));
      setResult(null);
      toast.success("تم تعبئة حقل الفحص من شريط البحث — راجعه ثم اضغط افحص الآن");
    }
    window.addEventListener("deraak:scan-prefill", onPrefill);
    return () => window.removeEventListener("deraak:scan-prefill", onPrefill);
  }, []);

  // A dashboard shortcut selects the real scanner tab without altering its saved inputs.
  useEffect(()=>{
    function select(e:Event){const k=(e as CustomEvent<{kind?:ScanKind}>).detail?.kind;if(k==="url"||k==="phone"||k==="message"){setKind(k);setResult(null)}}
    window.addEventListener("deraak:scan-select",select);
    return ()=>window.removeEventListener("deraak:scan-select",select);
  },[]);
  const value = values[kind];
  const active = KINDS.find((k) => k.value === kind)!;

  async function handleCheck() {
    const v = values[kind].trim();
    if (v.length < 3) {
      toast.error("أدخل قيمة أطول قبل الفحص");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, value: v, clientId: getClientId() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error ?? "تعذر إتمام الفحص");
      }
      setResult(data.result as ScanResult);
      setResultKind(kind);
      setHistory(
        pushHistory({
          kind,
          value: v.length > 120 ? v.slice(0, 120) + "…" : v,
          verdict: data.result.verdict,
          score: data.result.score,
          at: Date.now(),
        })
      );
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر إتمام الفحص");
    } finally {
      setLoading(false);
    }
  }

  function fillSample() {
    const sample = SAMPLES[kind];
    setValues((prev) => ({ ...prev, [kind]: sample.value }));
    setResult(null);
  }

  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text || text.trim().length === 0) {
        toast.error("الحافظة فارغة");
        return;
      }
      setValues((prev) => ({ ...prev, [kind]: text.trim() }));
      setResult(null);
      toast.success("تم اللصق من الحافظة ✅");
    } catch {
      toast.error("تعذر الوصول للحافظة — الصق يدوياً بالضغط المطول");
    }
  }

  function pickHistory(item: HistoryItem) {
    setKind(item.kind);
    setValues((prev) => ({ ...prev, [item.kind]: item.value }));
    setResult(null);
  }

  // v3.6.1 — المسح الحقيقي: محلي + خادمي (صفوف هذا المعرف حصراً)؛ فشل الخادم يُعلَن بصدق
  async function handleClearHistory() {
    const localCid = getClientId();
    clearHistoryStorage();
    setHistory([]);
    let serverOk = false;
    let serverDeleted: number | null = null;
    try {
      const res = await fetch(`/api/checks?cid=${encodeURIComponent(localCid)}`, { method: "DELETE" });
      if (res.ok) {
        const j = (await res.json()) as { deleted?: number };
        serverOk = true;
        serverDeleted = j.deleted ?? null;
      }
    } catch {
      /* الشبكة — نُبلغ بالمحلي فقط */
    }
    if (serverOk) {
      toast.success(serverDeleted === 0 ? "السجل محلي وخادمياً فارغ" : `تم المسح محلياً ومن الخادم (${serverDeleted} عمليات)`);
    } else {
      toast.warning("مُسح محلياً — تعذر مسح نسخة الخادم المنقّاة الآن، أعد المحاولة");
    }
  }

  return (
    <section id="check" className="mx-auto w-full max-w-4xl scroll-mt-24 px-4">
      <Tabs
        value={kind}
        onValueChange={(v) => {
          setKind(v as ScanKind);
          setResult(null);
        }}
      >
        <TabsList className="flex h-auto w-full gap-1 bg-card p-1.5 ring-1 ring-border">
          {KINDS.map((k) => (
            <TabsTrigger
              key={k.value}
              value={k.value}
              className="flex h-11 min-w-0 flex-1 flex-col gap-0.5 rounded-lg py-1.5 data-[state=active]:bg-primary/15 data-[state=active]:text-primary sm:h-14 sm:flex-row sm:gap-2"
            >
              <k.icon className="size-4 sm:size-5" aria-hidden />
              <span className="text-xs font-bold sm:text-sm">{k.label}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        {KINDS.map((k) => (
          <TabsContent key={k.value} value={k.value} className="mt-4">
            <div className="rounded-xl border border-border bg-card p-4 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor={`input-${k.value}`} className="text-sm font-bold text-foreground">
                  {k.label}
                </Label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={pasteFromClipboard}
                    className="flex items-center gap-1 rounded-full border border-border bg-background/60 px-3 py-1 text-xs font-bold text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
                  >
                    <ClipboardPaste className="size-3.5" aria-hidden />
                    لصق
                  </button>
                  <button
                    type="button"
                    onClick={fillSample}
                    className="flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-bold text-primary transition-colors hover:bg-primary/20"
                  >
                    <Sparkles className="size-3.5" aria-hidden />
                    جرّب مثالاً
                  </button>
                </div>
              </div>

              {k.value === "message" ? (
                <Textarea
                  id={`input-${k.value}`}
                  value={values[k.value]}
                  onChange={(e) => setValues((p) => ({ ...p, [k.value]: e.target.value }))}
                  placeholder={k.hint}
                  rows={5}
                  className="mt-2 resize-none bg-background/60 text-sm leading-relaxed"
                />
              ) : (
                <Input
                  id={`input-${k.value}`}
                  value={values[k.value]}
                  onChange={(e) => setValues((p) => ({ ...p, [k.value]: e.target.value }))}
                  placeholder={k.hint}
                  dir={k.value === "url" ? "ltr" : "auto"}
                  className="mt-2 h-12 bg-background/60 text-left text-sm sm:text-base"
                />
              )}

              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-muted-foreground">
                  🔒 لا يُخزَّن ما تكتبه إلا كسجل فحص مجهول بدون أي بيانات شخصية
                </p>
                <Button
                  onClick={handleCheck}
                  disabled={loading || values[k.value].trim().length < 3}
                  size="lg"
                  className="h-12 min-w-40 bg-primary font-extrabold text-primary-foreground hover:bg-primary/90"
                >
                  {loading ? (
                    <Loader2 className="size-5 animate-spin" aria-hidden />
                  ) : (
                    <>
                      <ScanSearch className="size-5" aria-hidden />
                      افحص الآن
                    </>
                  )}
                </Button>
              </div>
            </div>
          </TabsContent>
        ))}
      </Tabs>

      <ResultPanel
        key={resultKind + String(result?.input) + String(result?.score)}
        result={resultKind === kind ? result : null}
        loading={loading}
      />

      <CheckHistory items={history} onPick={pickHistory} onClear={handleClearHistory} />

      <p className="mt-4 text-center text-xs text-muted-foreground">
        مثال سريع: جرّب «{active.label}» مع الزر <span className="font-bold text-primary">جرّب مثالاً</span> أعلاه
      </p>
    </section>
  );
}
