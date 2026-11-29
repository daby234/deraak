"use client";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpLeft, Bot, ClipboardList, FileLock2, Link2, MessageSquareText, ShieldCheck, Headset, ShieldAlert, BookOpen, Megaphone, type LucideIcon } from "lucide-react";
import { navigateToSection } from "@/lib/ai/handoff";
import { useId } from "react";
import { useShell } from "@/components/shell/shell-context";
import { APP_VERSION } from "@/lib/version";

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
export function ModernHome(){
  const {navigate,activeView}=useShell();
  const release=useQuery<{version:string;changelog:string;buildTime?:string}>({queryKey:["d27-release"],queryFn:async()=>{const r=await fetch("/api/version",{cache:"no-store"});if(!r.ok)throw new Error("release unavailable");return r.json()},enabled:activeView==="dashboard",staleTime:120000,retry:false});
  function scan(kind:"url"|"message"){window.dispatchEvent(new CustomEvent("deraak:scan-select",{detail:{kind}}));navigate("check")}
  const primary:{label:string;desc:string;icon:LucideIcon;action:()=>void}[]=[
    {label:"مساعدة ضد الابتزاز والتهديد",desc:"تحدث مع مساعد درعك واحصل على إرشاد وخطة حماية لحالتك.",icon:Headset,action:()=>navigate("help")},
    {label:"تقديم بلاغ ابتزاز",desc:"جهّز بلاغاً خاصاً بك داخل المنصة، دون اشتراط اسم أو رقم هاتف.",icon:ShieldAlert,action:()=>navigateToSection("blackmail","report")},
    {label:"حفظ الأدلة",desc:"احتفظ بلقطات الشاشة والرسائل والمستندات في خزانة الأدلة.",icon:FileLock2,action:()=>navigate("vault")},
    {label:"متابعة بلاغي",desc:"تابع حالة بلاغك باستخدام الرقم المرجعي ورمز التتبع.",icon:ClipboardList,action:()=>navigate("track")},
  ];
  const secondary:{label:string;icon:LucideIcon;action:()=>void}[]=[
    {label:"فحص الروابط والأرقام",icon:Link2,action:()=>scan("url")},
    {label:"فحص الرسائل المشبوهة",icon:MessageSquareText,action:()=>scan("message")},
    {label:"المساعد الذكي العام",icon:Bot,action:()=>{window.dispatchEvent(new CustomEvent("deraak:ai-tab",{detail:{tab:"assistant"}}));navigate("ai")}},
    {label:"البلاغات المجتمعية",icon:Megaphone,action:()=>navigate("reports")},
  ];
  return <div className="d27-home" dir="rtl">
    <section className="d27-hero">
      <div className="d27-hero-copy"><span className="d27-eyebrow"><ShieldCheck size={16} aria-hidden/> منصة مساندة ضد الابتزاز الإلكتروني</span><h1>درعك<span className="d27-hero-dot">.</span></h1><h2>تتعرض للابتزاز أو التهديد الإلكتروني؟</h2><p>احصل على إرشاد للتعامل مع التهديد، وحماية خصوصيتك، وحفظ الأدلة، وتجهيز بلاغك ومتابعته داخل المنصة. القرار في مشاركة بياناتك وإرسال البلاغ بيدك.</p><button type="button" className="d27-cta" onClick={()=>navigate("help")}><Headset size={19} aria-hidden/>أحتاج مساعدة الآن<ArrowLeft size={18} aria-hidden/></button><small className="d27-hero-note">يمكنك البدء بالإرشاد دون إنشاء حساب أو إرسال بلاغ.</small></div>
      <div className="d27-hero-visual"><SecurityIllustration/></div>
    </section>
    <section aria-labelledby="d27-services-title" className="d27-services"><div className="d27-section-heading"><h2 id="d27-services-title">مركز مساندة ضحايا الابتزاز</h2></div><div className="d27-services-grid d27-victim-grid">{primary.map(({label,desc,icon:Icon,action})=><button key={label} type="button" className="d27-service-card d27-victim-card" onClick={action}><span className="d27-service-icon"><Icon aria-hidden/></span><strong>{label}</strong><small>{desc}</small><ArrowUpLeft className="d27-card-arrow" aria-hidden/></button>)}</div></section>
    <section className="d27-safety-panel" aria-labelledby="d27-safety-title"><div><BookOpen size={23} aria-hidden/><h2 id="d27-safety-title">خطوات تساعدك على التعامل مع المبتز</h2></div><p>تجنّب دفع المال أو إرسال صور أو بيانات إضافية. احتفظ بالأدلة إذا كان ذلك آمناً، واستعن بشخص موثوق. إذا كان هناك خطر مباشر على سلامتك، تواصل مع جهات الطوارئ المحلية.</p><button type="button" onClick={()=>navigateToSection("blackmail","awareness")}>إرشادات الحماية والتوعية <ArrowLeft size={16} aria-hidden/></button><small>درعك منصة تجريبية للمساندة، وليست جهة طوارئ رسمية. البلاغات لا تُحال إلى جهة خارجية في هذه النسخة.</small></section>
    <section className="d27-services d27-secondary" aria-labelledby="d27-tools-title"><div className="d27-section-heading"><h2 id="d27-tools-title">أدوات الحماية المساندة</h2><button onClick={()=>navigate("tools")} type="button">جميع الأدوات <ArrowLeft size={15} aria-hidden/></button></div><div className="d27-services-grid d27-secondary-grid">{secondary.map(({label,icon:Icon,action})=><button key={label} type="button" className="d27-service-card" onClick={action}><span className="d27-service-icon"><Icon aria-hidden/></span><span>{label}</span><ArrowUpLeft className="d27-card-arrow" aria-hidden/></button>)}</div></section>
    <section className="d27-panel d27-release-panel" aria-label="آخر التحديثات"><div className="d27-panel-title"><h2>آخر التحديثات</h2><span className="d27-release" dir="ltr">{APP_VERSION}</span></div>{release.isLoading?<p className="d27-state">جارٍ التحميل…</p>:release.isError||!release.data?<p className="d27-state">تعذر جلب سجل التحديثات.</p>:<div className="d27-update"><span aria-hidden className="d27-update-dot"/><div><b dir="ltr">DERAAK {release.data.version}</b><p>{release.data.changelog}</p></div></div>}</section>
  </div>
}
