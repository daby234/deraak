"use client";

import { useQuery } from "@tanstack/react-query";
import { BrainCircuit, ChevronRight, ClipboardList, Crosshair, Database, FileSearch, Layers, Link2, ScanLine, ShieldCheck, Shield, LockKeyhole, type LucideIcon } from "lucide-react";
import { useShell } from "@/components/shell/shell-context";
import type { ViewId } from "@/components/shell/nav-config";
import { useOnline } from "@/components/shell/use-online";

const MODULES: {ar:string; en:string; icon:LucideIcon; view:ViewId; lab?:boolean}[] = [
  {ar:"تحليل الروابط",en:"URL INTELLIGENCE",icon:Link2,view:"check"},
  {ar:"تحليل الملفات",en:"FILE FORENSICS",icon:FileSearch,view:"ai",lab:true},
  {ar:"مكافحة الابتزاز",en:"CYBER DEFENSE",icon:ShieldCheck,view:"help"},
  {ar:"رصد التهديدات",en:"THREAT RADAR",icon:Crosshair,view:"stats"},
  {ar:"خزانة الأدلة",en:"EVIDENCE VAULT",icon:Database,view:"vault"},
  {ar:"البلاغات الأمنية",en:"SECURITY REPORTS",icon:ClipboardList,view:"reports"},
];

export function PhantomHome({ serverReady, serverFailed }: { serverReady: boolean; serverFailed: boolean }) {
  const { navigate, activeView } = useShell();
  const online = useOnline();
  const ai = useQuery<{overall:string; overallLabel:string}>({
    queryKey:["phantom-ai-status"],
    queryFn:async () => {
      const response = await fetch("/api/ai/status", {cache:"no-store"});
      if(!response.ok) throw new Error("AI status unavailable");
      return response.json();
    },
    enabled: activeView === "dashboard" && online,
    staleTime:60_000,
    retry:false,
  });
  function openModule(m:typeof MODULES[number]) {
    if(m.lab) window.dispatchEvent(new CustomEvent("deraak:ai-tab",{detail:{tab:"lab"}}));
    navigate(m.view);
  }
  const scanState=!online||serverFailed?"OFFLINE":serverReady?"ONLINE":"CHECKING";
  const aiState=!online||ai.isError?"OFFLINE":ai.data?.overall==="responding"?"ONLINE":ai.data?.overall==="configured"?"READY":ai.data?"LOCAL":"CHECKING";
  return (
    <div className="phantom-home" dir="ltr">
      <section className="phantom-hero" aria-label="DERAAK PHANTOM ELITE">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/phantom-emblem.webp" width={200} height={183} alt="DERAAK" fetchPriority="high" />
      </section>
      <section className="phantom-status" aria-label="حالة المنصة">
        <div className="phantom-status-item"><Layers aria-hidden/><div dir="rtl"><b>DERAAK</b><strong>DEMO</strong><small>نسخة تجريبية</small></div></div>
        <div className="phantom-status-item"><ScanLine aria-hidden/><div dir="rtl"><b>محرك الفحص</b><strong dir="ltr">{scanState}</strong><small>{scanState==="ONLINE"?"الخادم متاح":scanState==="OFFLINE"?"غير متصل":"جارٍ التحقق"}</small></div></div>
        <div className="phantom-status-item"><BrainCircuit aria-hidden/><div dir="rtl"><b>الذكاء الاصطناعي</b><strong dir="ltr">{aiState}</strong><small>{aiState==="READY"?"مهيأ دون اختبار":aiState==="LOCAL"?"محرك دراك":aiState==="ONLINE"?"متصل":aiState==="OFFLINE"?"غير متصل":"جارٍ التحقق"}</small></div></div>
      </section>
      <div className="phantom-operational">
        <section aria-labelledby="phantom-module-title">
          <div className="phantom-module-heading"><h1 id="phantom-module-title" dir="rtl">ترسانة الحماية</h1><span>MODULES / 06</span></div>
          <div className="phantom-modules">
            {MODULES.map((m,i)=><button key={m.en} type="button" className="phantom-module" onClick={()=>openModule(m)}>
              <span className="phantom-square"><m.icon aria-hidden/></span><span className="phantom-module-text"><b dir="rtl">{m.ar}</b><small>{m.en}</small></span><span className="phantom-number" aria-hidden>{String(i+1).padStart(2,"0")}</span>
            </button>)}
          </div>
        </section>
        <aside className="phantom-assistant" dir="rtl">
          <h2>قوى تشغيلية</h2>
          <button type="button" className="phantom-assistant-link" onClick={()=>navigate("ai")} aria-label="فتح المساعد السيبراني">
            <span className="phantom-shield"><Shield aria-hidden/><LockKeyhole aria-hidden/></span>
            <b>المساعد السيبراني</b>
            <small>الذكاء الاصطناعي — DERAAK AI</small>
          </button>
          <button type="button" className="phantom-cta" onClick={()=>navigate("check")}>دخول مركز الفحص<ChevronRight aria-hidden/></button>
        </aside>
      </div>
    </div>
  );
}
