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
import { motion } from "framer-motion";
import { Bot, BrainCircuit, FlaskConical, Radar, ScanSearch, Siren } from "lucide-react";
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
  { label: "حماية المستخدم والابتزاز", hint: "لأي شخص تعرض لتهديد أو يحتاج إرشاداً — بلا حساب ولا بيانات", tabs: ["overview", "agent", "assistant", "detector", "analyzer", "assessment", "guide"] },
  { label: "مختبر الأمن الأخلاقي", hint: "لمن يملك أصولاً ونطاقات مصرّح بها — تحقق ملكية وفحص محدود", tabs: ["lab"] },
  { label: "الخبرة الدفاعية المتقدمة", hint: "تحليل أمني وخطط حوادث واستخبارات — للمهتمين والمختصين", tabs: ["analysis", "incident", "intel"] },
];

export function CyberAiSection() {
  const [tab, setTab] = useState<CyberAiTab>("overview");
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
    <section id="ai" className="mx-auto w-full max-w-7xl scroll-mt-24 px-4" aria-labelledby="ai-title">
      {/* ترويسة القسم */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-60px" }}
        transition={{ duration: 0.35 }}
        className="card-lux relative overflow-hidden rounded-2xl border border-primary/20 bg-gradient-to-b from-primary/10 to-transparent p-5 shadow-[0_18px_50px_-24px_rgb(0_0_0/62%)] sm:p-7"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <span className="relative flex size-14 shrink-0 items-center justify-center rounded-2xl border border-white/25 bg-white/6 shadow-[0_0_35px_-10px_rgb(244_247_255/55%)] ring-1 ring-white/25">
              <span aria-hidden className="ghost-pulse absolute inset-0 rounded-2xl ring-1 ring-white/30" />
              <BrainCircuit className="size-8 text-foreground" aria-hidden />
            </span>
            <div>
              <h2 id="ai-title" className="text-2xl font-black text-foreground sm:text-3xl">
                DERAAK AI — الذكاء الاصطناعي للحماية الرقمية
              </h2>
              <p className="mt-1 font-mono text-sm font-semibold text-slate-300" dir="ltr">
                DERAAK AI — Intelligent Digital Protection
              </p>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                مسارَان واضحان: <span className="font-bold text-foreground">حماية المستخدم والابتزاز</span> — مساعد عربي خبير،
                كاشف تهديدات، محلل ابتزاز يجهّز مسودة بلاغ، تصنيف خطورة، ودليل حماية؛ و
                <span className="font-bold text-slate-300"> مختبر الأمن الأخلاقي</span> — مراجعة ساكنة لملفاتك ونطاقاتك
                المصرّح بها بعد إثبات ملكية، بلا أي فحص لمواقع الآخرين. ومعها خبرة دفاعية متقدمة: تحليل أمني شامل، خطط
                استجابة للحوادث، واستخبارات تهديدات.
              </p>
            </div>
          </div>
        </div>

        {/* مبادئ صادقة ثابتة */}
        <ul className="mt-5 flex flex-wrap gap-2" aria-label="مبادئ قسم الذكاء الاصطناعي">
          {["مؤشرات واحتمالات — لا حكم نهائي", "لا تخزين للمحادثات على الخادم", "الملفات تُحلل لحظياً ثم تضيع", "الموافقة الصريحة قبل أي إرسال خارجي", "المختبر: أصولك فقط بعد إثبات ملكية"].map((p) => (
            <li key={p} className="rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-bold text-amber-200">
              {p}
            </li>
          ))}
        </ul>

        {/* محدد محرك الذكاء الاصطناعي */}
        <div className="mt-4 rounded-xl border border-border/70 bg-background/50 p-3">
          <EngineSelector value={engine} onChange={chooseEngine} />
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            المحرك المحلي مجاني وافتراضي، وQwen اختياري داخل المحادثة. OpenAI اختياري فقط عند اختيار المستخدم وموافقته وتوفر المفتاح؛ لا انتقال تلقائياً إلى خدمة مدفوعة.
          </p>
        </div>
      </motion.div>

      {/* التبويبات — مسارات مجمّعة واضحة */}
      <div className="mt-6">
        <div role="tablist" aria-label="أدوات الذكاء الاصطناعي" className="space-y-3">
          {TAB_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2">
                <p className="text-xs font-black text-amber-300">{group.label}</p>
                <p className="text-[10px] font-bold text-muted-foreground">{group.hint}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {group.tabs.map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={tab === id}
                    onClick={() => setTab(id)}
                    className={`flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-bold transition-all duration-300 ${
                      tab === id
                        ? "border-primary/45 bg-primary/15 text-amber-200 shadow-[inset_0_1px_0_0_rgb(229_199_121/12%)]"
                        : "border-transparent text-muted-foreground hover:bg-primary/10 hover:text-foreground"
                    }`}
                  >
                    {id === "overview" && <Bot className="size-4" aria-hidden />}
                    {id === "analysis" && <ScanSearch className="size-4" aria-hidden />}
                    {id === "incident" && <Siren className="size-4" aria-hidden />}
                    {id === "intel" && <Radar className="size-4" aria-hidden />}
                    {id === "lab" && <FlaskConical className="size-4" aria-hidden />}
                    {TAB_LABELS[id]}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4" role="tabpanel" aria-label={TAB_LABELS[tab]}>
          {tab === "overview" && <CyberAiDashboard onNavigate={setTab} />}
          {tab === "agent" && <CyberAiAgent />}
          {tab === "assistant" && <AiAssistant engine={engine} />}
          {tab === "detector" && <AiThreatDetector />}
          {tab === "analyzer" && <AiBlackmailAnalyzer />}
          {tab === "assessment" && <AiRiskAssessment />}
          {tab === "guide" && <AiProtectionGuide />}
          {tab === "lab" && <AiEthicalLab />}
          {tab === "analysis" && <AiSecurityAnalysis engine={engine} />}
          {tab === "incident" && <AiIncidentPlanner engine={engine} />}
          {tab === "intel" && <AiThreatIntel engine={engine} />}
        </div>
      </div>
    </section>
  );
}
