"use client";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpLeft, Bot, ClipboardList, FileLock2, Link2, MessageSquareText, ShieldCheck, ScanLine, Activity, FileCheck2, type LucideIcon } from "lucide-react";
import { useId } from "react";
import { useShell } from "@/components/shell/shell-context";
import { APP_VERSION } from "@/lib/version";

export type HomeStats = {totalChecks:number;reportsTotal:number;verdictCounts:Record<string,number>};
function SecurityIllustration(){
  const id=useId().replace(/:/g,"");
  const edge=id+"edge",face=id+"face",lock=id+"lock",glow=id+"glow";
  return <svg className="d27-hero-art" viewBox="0 0 460 310" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={edge} x1="108" y1="36" x2="326" y2="250" gradientUnits="userSpaceOnUse"><stop stopColor="#a7edff"/><stop offset=".36" stopColor="#478fb4"/><stop offset=".65" stopColor="#00d4d8"/><stop offset="1" stopColor="#25516d"/></linearGradient>
      <linearGradient id={face} x1="170" y1="50" x2="285" y2="255" gradientUnits="userSpaceOnUse"><stop stopColor="#133b55"/><stop offset=".55" stopColor="#091a31"/><stop offset="1" stopColor="#07101f"/></linearGradient>
      <linearGradient id={lock} x1="194" y1="105" x2="257" y2="202" gradientUnits="userSpaceOnUse"><stop stopColor="#d3f2ff"/><stop offset="1" stopColor="#5598bf"/></linearGradient>
      <radialGradient id={glow}><stop stopColor="#1b95b7" stopOpacity=".35"/><stop offset="1" stopColor="#00d4d8" stopOpacity="0"/></radialGradient>
    </defs>
    <ellipse cx="230" cy="275" rx="153" ry="22" fill={`url(#${glow})`}/>
    <ellipse cx="229" cy="148" rx="174" ry="142" fill={`url(#${glow})`} opacity=".58"/>
    <ellipse cx="230" cy="151" rx="154" ry="43" transform="rotate(-23 230 151)" stroke="#22d6e5" strokeWidth="1.5" opacity=".45"/>
    <path d="M230 23 329 63 325 132C321 191 279 239 230 268 181 239 139 191 135 132L131 63Z" fill={`url(#${edge})`}/>
    <path d="M230 37 315 72 311 132C307 183 275 225 230 253 185 225 153 183 149 132L145 72Z" fill={`url(#${face})`} stroke="#b3eaff" strokeOpacity=".42" strokeWidth="1.5"/>
    <path d="M230 47 305 78 302 132C298 179 270 216 230 242" stroke="#4cbac9" strokeWidth="1.2" opacity=".48"/>
    <path d="M208 136v-18a22 22 0 0 1 44 0v18" stroke={`url(#${lock})`} strokeWidth="8" strokeLinecap="round"/>
    <rect x="197" y="133" width="66" height="61" rx="12" fill={`url(#${lock})`}/><circle cx="230" cy="156" r="7" fill="#0b1b30"/><path d="M230 160v13" stroke="#0b1b30" strokeWidth="6" strokeLinecap="round"/>
    <path d="M85 202c35 15 106-1 173-30 81-35 136-80 119-103" stroke="#42e2e7" strokeWidth="1.8" strokeLinecap="round" opacity=".85"/>
  </svg>;
}
export function ModernHome({stats,statsLoading,statsError,onStat}:{stats?:HomeStats;statsLoading:boolean;statsError:boolean;onStat:()=>void}){
  const {navigate,activeView}=useShell();
  const release=useQuery<{version:string;changelog:string;buildTime?:string}>({queryKey:["d27-release"],queryFn:async()=>{const r=await fetch("/api/version",{cache:"no-store"});if(!r.ok)throw new Error("release unavailable");return r.json()},enabled:activeView==="dashboard",staleTime:120000,retry:false});
  function scan(kind:"url"|"message"){window.dispatchEvent(new CustomEvent("deraak:scan-select",{detail:{kind}}));navigate("check")}
  const items:{label:string;icon:LucideIcon;action:()=>void}[]=[
    {label:"فحص الروابط والأرقام",icon:Link2,action:()=>scan("url")},
    {label:"فحص الرسائل المشبوهة",icon:MessageSquareText,action:()=>scan("message")},
    {label:"تقديم بلاغ جديد",icon:ClipboardList,action:()=>window.dispatchEvent(new Event("deraak:report-menu"))},
    {label:"المساعد الذكي",icon:Bot,action:()=>{window.dispatchEvent(new CustomEvent("deraak:ai-tab",{detail:{tab:"assistant"}}));navigate("ai")}},
    {label:"خزانة الأدلة",icon:FileLock2,action:()=>navigate("vault")},
  ];
  return <div className="d27-home" dir="rtl">
    <section className="d27-hero">
      <div className="d27-hero-copy"><span className="d27-eyebrow"><ShieldCheck size={16} aria-hidden/> الحماية الرقمية</span><h1>درعك<span className="d27-hero-dot">.</span></h1><h2>معاً.. نحو بيئة رقمية أكثر أماناً</h2><p>منصة لمساندتك ضد الابتزاز الإلكتروني وفحص الروابط والأرقام والرسائل المشبوهة، وتقديم البلاغات وحفظ الأدلة.</p><button type="button" className="d27-cta" onClick={()=>navigate("help")}><ShieldCheck size={19} aria-hidden/>أحتاج مساعدة الآن<ArrowLeft size={18} aria-hidden/></button></div>
      <div className="d27-hero-visual"><SecurityIllustration/></div>
    </section>
    <section aria-labelledby="d27-services-title" className="d27-services"><div className="d27-section-heading"><h2 id="d27-services-title">الخدمات الأساسية</h2><button onClick={()=>navigate("tools")} type="button">جميع الخدمات <ArrowLeft size={15} aria-hidden/></button></div><div className="d27-services-grid">{items.map(({label,icon:Icon,action})=><button key={label} type="button" className="d27-service-card" onClick={action}><span className="d27-service-icon"><Icon aria-hidden/></span><span>{label}</span><ArrowUpLeft className="d27-card-arrow" aria-hidden/></button>)}</div></section>
    <section className="d27-insights" aria-label="نظرة عامة على المنصة">
      <article className="d27-panel"><div className="d27-panel-title"><h2>إحصائيات المنصة</h2><button type="button" onClick={onStat} aria-label="عرض مركز العمليات"><ArrowUpLeft size={17} aria-hidden/></button></div>
      {statsLoading?<p className="d27-state" role="status">جارٍ تحميل الإحصائيات…</p>:statsError||!stats?<p className="d27-state" role="status">تعذر جلب الإحصائيات حالياً.</p>:<div className="d27-stat-grid">{[{name:"عمليات الفحص",n:stats.totalChecks,icon:ScanLine},{name:"بلاغات مجتمعية",n:stats.reportsTotal,icon:Activity},{name:"نتائج آمنة",n:stats.verdictCounts?.safe,icon:FileCheck2}].map(({name,n,icon:Icon})=><div key={name}><Icon aria-hidden/><strong>{typeof n==="number"?n.toLocaleString("ar"):"—"}</strong><small>{name}</small></div>)}</div>}
      </article>
      <article className="d27-panel d27-trust"><ShieldCheck size={44} aria-hidden/><h2>درعك معك</h2><p>نتائج الفحص مؤشرات مساعدة، وليست ضماناً مطلقاً للأمان.</p><button type="button" onClick={()=>navigate("tips")}>نصائح للحماية <ArrowLeft size={15} aria-hidden/></button></article>
      <article className="d27-panel"><div className="d27-panel-title"><h2>آخر التحديثات</h2><span className="d27-release" dir="ltr">{APP_VERSION}</span></div>{release.isLoading?<p className="d27-state">جارٍ التحميل…</p>:release.isError||!release.data?<p className="d27-state">تعذر جلب سجل التحديثات.</p>:<div className="d27-update"><span aria-hidden className="d27-update-dot"/><div><b dir="ltr">DERAAK {release.data.version}</b><p>{release.data.changelog}</p></div></div>}<button className="d27-text-link" type="button" onClick={()=>window.dispatchEvent(new Event("deraak:system-menu"))}>استكشاف النظام <ArrowLeft size={15} aria-hidden/></button></article>
    </section>
  </div>
}
