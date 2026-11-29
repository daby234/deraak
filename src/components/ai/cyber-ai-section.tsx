"use client";

/**
 * قسم CYBER AI — لوحة الذكاء الاصطناعي داخل درعك (CYBER GUARD).
 * يضم: لوحة القيادة، المساعد الذكي، كاشف التهديدات، محلل الابتزاز،
 * تقييم الخطورة، ودليل الحماية الشخصية.
 *
 * مبادئ صادقة معروضة دائماً:
 * - كل التحليل «مؤشرات واحتمالات» — لا تأكيد لوقوع جريمة.
 * - شارة واضحة للوضع: نموذج حقيقي متصل أو محرك قواعد محلي (تجريبي).
 * - المحادثات والتحليلات لا تُخزَّن على الخادم.
 */
import { useEffect, useState } from "react";
import { Bot, ClipboardList, ShieldCheck, Settings, ChevronDown } from "lucide-react";
import { useShell } from "@/components/shell/shell-context";
import { navigateToSection } from "@/lib/ai/handoff";
import { CyberAiDashboard } from "@/components/ai/ai-dashboard";
import { AiAssistant } from "@/components/ai/ai-assistant";
import { AiThreatDetector } from "@/components/ai/ai-threat-detector";
import { AiBlackmailAnalyzer } from "@/components/ai/ai-blackmail-analyzer";
import { AiRiskAssessment } from "@/components/ai/ai-risk-assessment";
import { AiProtectionGuide } from "@/components/ai/ai-protection-guide";
import { AiSecurityAnalysis } from "@/components/ai/ai-security-analysis";
import { AiIncidentPlanner } from "@/components/ai/ai-incident-planner";
import { AiThreatIntel } from "@/components/ai/ai-threat-intel";
import { AiEthicalLab } from "@/components/ai/ai-lab";
import { ENGINE_STORAGE_KEY, EngineSelector, type EngineChoice } from "@/components/ai/ai-shared";

import { CyberAiAgent } from "@/components/ai/cyber-agent";
export type CyberAiTab =
  | "overview"
  | "agent"
  | "assistant"
  | "detector"
  | "analyzer"
  | "assessment"
  | "guide"
  | "lab"
  | "analysis"
  | "incident"
  | "intel";

const TAB_LABELS: Record<CyberAiTab, string> = {
  overview: "لوحة الذكاء الاصطناعي",
  agent: "الوكيل السيبراني",
  assistant: "المساعد الذكي",
  detector: "كاشف التهديدات",
  analyzer: "محلل الابتزاز",
  assessment: "تقييم الخطورة",
  guide: "دليل الحماية",
  lab: "المختبر الأخلاقي",
  analysis: "التحليل الأمني الشامل",
  incident: "خطة الاستجابة للحوادث",
  intel: "استخبارات التهديدات",
};

/** v3.4.3 — مساران واضحان داخل CYBER AI: حماية المستخدم ثم المختبر الأخلاقي */
const TAB_GROUPS: Array<{ label: string; hint: string; tabs: CyberAiTab[] }> = [
  { label: "حماية المستخدم والابتزاز", hint: "لأي شخص تعرض لتهديد أو يحتاج إرشاداً — بلا حساب ولا بيانات", tabs: ["analyzer", "detector", "assessment", "guide", "overview", "agent"] },
  { label: "مختبر الأمن الأخلاقي", hint: "لمن يملك أصولاً ونطاقات مصرّح بها — تحقق ملكية وفحص محدود", tabs: ["lab"] },
  { label: "الخبرة الدفاعية المتقدمة", hint: "تحليل أمني وخطط حوادث واستخبارات — للمهتمين والمختصين", tabs: ["analysis", "incident", "intel"] },
];

export function CyberAiSection() {
  const [tab, setTab] = useState<CyberAiTab>("assistant");
  const {navigate}=useShell();
  const [engine, setEngine] = useState<EngineChoice>("auto");

  // استرجاع اختيار المحرك من جهاز المستخدم (بلا خادم، بلا تتبع) — بعد أول رسم
  // لتجنب تعارض الترطيب: الرسم الأول دائماً «تلقائي» ثم نزامننا مع المخزون المحلي
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      try {
        const saved = localStorage.getItem(ENGINE_STORAGE_KEY);
        if (saved === "auto" || saved === "openai") setEngine(saved);
        else if (saved === "zai") localStorage.setItem(ENGINE_STORAGE_KEY, "auto");
      } catch {}
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    function selectTab(event: Event) {
      const tab = (event as CustomEvent<{tab?:CyberAiTab}>).detail?.tab;
      if(tab && Object.prototype.hasOwnProperty.call(TAB_LABELS,tab)) setTab(tab);
    }
    window.addEventListener("deraak:ai-tab",selectTab);
    return ()=>window.removeEventListener("deraak:ai-tab",selectTab);
  }, []);

  function chooseEngine(v: EngineChoice) {
    setEngine(v);
    try {
      localStorage.setItem(ENGINE_STORAGE_KEY, v);
    } catch {}
  }

  return (
    <section id="ai" className="mx-auto w-full max-w-4xl scroll-mt-24 px-3 sm:px-5" aria-labelledby="ai-title">
      <div className="d27-ai-heading">
        <span className="d27-ai-mark"><Bot aria-hidden/></span>
        <div className="min-w-0"><h2 id="ai-title">مساعد درعك الذكي</h2><p dir="ltr" className="text-xs font-bold text-primary">DERAAK AI</p><p className="mt-1 text-sm text-muted-foreground">مساعدك الأساسي للتعامل مع الابتزاز والتهديد الإلكتروني، وخطوات الحماية المناسبة لحالتك.</p></div>
      </div>
      <div className="d27-ai-actions">
        <button type="button" onClick={()=>setTab("assistant")} aria-pressed={tab==="assistant"}><Bot size={17} aria-hidden/>المحادثة</button>
        <button type="button" onClick={()=>navigateToSection("blackmail","report")}><ClipboardList size={17} aria-hidden/>تقديم بلاغ ابتزاز</button>
        <button type="button" onClick={()=>navigate("help")}><ShieldCheck size={17} aria-hidden/>تجهيز البلاغ خطوة بخطوة</button>
      </div>
      <div className={tab==="assistant"?"mt-4":"hidden"} aria-hidden={tab!=="assistant"} inert={tab!=="assistant"}>
        <AiAssistant engine={engine} />
      </div>
      {tab!=="assistant" && <div className="mt-4" role="tabpanel" aria-label={TAB_LABELS[tab]}>
          <button type="button" className="mb-3 text-sm font-bold text-primary" onClick={()=>setTab("assistant")}>العودة إلى محادثة مساعد درعك</button>
          {tab === "overview" && <CyberAiDashboard onNavigate={setTab} />}
          {tab === "agent" && <CyberAiAgent />}
          {tab === "detector" && <AiThreatDetector />}
          {tab === "analyzer" && <AiBlackmailAnalyzer />}
          {tab === "assessment" && <AiRiskAssessment />}
          {tab === "guide" && <AiProtectionGuide />}
          {tab === "lab" && <AiEthicalLab />}
          {tab === "analysis" && <AiSecurityAnalysis engine={engine} />}
          {tab === "incident" && <AiIncidentPlanner engine={engine} />}
          {tab === "intel" && <AiThreatIntel engine={engine} />}
      </div>}
      <details className="d27-extras">
        <summary className="d27-ai-summary"><ChevronDown size={17} aria-hidden/> أدوات الذكاء المساندة والمتقدمة</summary>
        <div className="space-y-4 pt-3">
          {TAB_GROUPS.map(group=><div key={group.label}><p className="text-xs font-bold text-muted-foreground">{group.label}</p><p className="mb-2 text-[11px] text-muted-foreground">{group.hint}</p><div className="flex flex-wrap gap-2">{group.tabs.map(id=><button key={id} type="button" aria-pressed={tab===id} onClick={()=>setTab(id)} className={`min-h-11 rounded-xl border px-3 text-sm font-bold ${tab===id?"border-primary/60 bg-primary/10 text-primary":"border-border bg-background/40 text-foreground"}`}>{TAB_LABELS[id]}</button>)}</div></div>)}
          <p className="text-xs leading-relaxed text-muted-foreground">التحليلات مؤشرات وليست أحكاماً نهائية. المختبر للأصول التي تملكها أو تملك تصريحاً بفحصها فقط.</p>
        </div>
      </details>
      <details className="d27-extras mb-6">
        <summary className="d27-ai-summary"><Settings size={17} aria-hidden/> إعدادات محرك المساعد</summary>
        <div className="pt-3"><EngineSelector value={engine} onChange={chooseEngine}/><p className="mt-2 text-xs leading-relaxed text-muted-foreground">مساعد درعك يعمل دون تنزيل ملفات على جهازك. يستخدم النموذج التوليدي الخاص عند تفعيله على الخادم، مع إرشاد سياقي للحالات الحساسة والاحتياط. OpenAI اختياري للأسئلة التعليمية العامة الثابتة فقط بعد الموافقة وتوفر المفتاح.</p></div>
      </details>
    </section>
  );
}
