/**
 * المحرك التحليلي الموحّد — يجمع بين المحرك المحلي (قواعد معجمية حقيقية)
 * والنموذج اللغوي عند توفره. النتيجة دائماً «مؤشرات واحتمالات» مع ذكر
 * صريح لوضع التشغيل: ai (نموذج حقيقي) أو local (قواعد محلية — تجريبي).
 *
 * خصوصية: كل التحليل في الذاكرة؛ لا يُخزَّن أي محتوى مرل على القرص إطلاقاً.
 */
import { scanMessage, scanPhone, scanUrl, extractPhonesFromText, extractUrlsFromText, type ScanCheck } from "@/lib/scanner";
import {
  BLACKMAIL_GROUPS,
  SCAM_GROUPS,
  extractAccounts,
  extractAmounts,
  splitSentences,
  type LexiconGroup,
} from "@/lib/ai/lexicon";
import { ASSISTANT_FALLBACK_ANSWER, ASSISTANT_KNOWLEDGE, matchPlaybook, type GuidePlaybook } from "@/lib/ai/knowledge";
import { ASSESS_SYSTEM, BLACKMAIL_ANALYZE_SYSTEM, DETECT_SYSTEM, GUIDE_SYSTEM, INCIDENT_PLAN_SYSTEM, SECURITY_ANALYSIS_SYSTEM, THREAT_INTEL_SYSTEM, VISION_BLACKMAIL_PROMPT } from "@/lib/ai/prompts";
import { chatJson, chatJsonE, extractJson, sanitizeText, clampScore, visionText, type EnginePref, type EngineUsed } from "@/lib/ai/zai";
import { validateUploadFile } from "@/lib/ai/file-validate";
import { BLACKMAIL_CATEGORIES } from "@/lib/blackmail/constants";
import { recordAiCall, recordAiReject, type AiMetricKind } from "@/lib/ai/metrics";

export type AiMode = "ai" | "local";
export type RiskLevel = "low" | "medium" | "high" | "urgent";

export const LEVEL_LABELS: Record<RiskLevel, string> = {
  low: "منخفضة",
  medium: "متوسطة",
  high: "مرتفعة",
  urgent: "عاجلة",
};

function groupMatches(text: string, group: LexiconGroup): boolean {
  return group.patterns.some((p) => p.test(text));
}

/* ═══════════════ 1) كشف التهديدات (رسالة / رابط / رقم) ═══════════════ */

export interface DetectOutcome {
  mode: AiMode;
  kind: "url" | "phone" | "message";
  verdict: "safe" | "suspicious" | "dangerous";
  score: number;
  checks: ScanCheck[];
  positives: string[];
  advice: string[];
  aiSummary: string | null;
  aiTechnique: string | null;
  aiIndicators: string[];
  disclaimer: string;
}

export async function runThreatDetection(
  kind: "url" | "phone" | "message",
  rawContent: string,
  /** v3.4.6 — افتراضي false: بلا موافقة صريحة لا يغادر أي حرف محتوى الخادم */
  externalAllowed = false,
): Promise<DetectOutcome> {
  const content = sanitizeText(rawContent, 4000);
  const base =
    kind === "url"
      ? scanUrl(content)
      : kind === "phone"
        ? scanPhone(content)
        : scanMessage(content);

  const score = clampScore(base.score, 0);
  const verdict = score >= 65 ? "dangerous" : score >= 30 ? "suspicious" : "safe";

  // الإثراء اللغوي: نعطيه نتيجة المحرك المحلي ليبني عليها بدل التكرار
  // v3.4.6 — بلا موافقة صريحة: القفز على أي اتصال خارجي منعًا كاملاً — النتيجة
  // المحلية الصادقة تعود فوراً بوسم واضح، ولا يُرسل أي حرف للمزود.
  let aiSummary: string | null = null;
  let aiTechnique: string | null = null;
  let aiIndicators: string[] = [];

  if (!externalAllowed) {
    recordAiReject("detect", "consent-local");
    recordAiCall("detect", { mode: "local" });
    return {
      mode: "local",
      kind,
      verdict,
      score,
      checks: base.checks,
      positives: base.positives,
      advice: base.advice,
      aiSummary: null,
      aiTechnique: null,
      aiIndicators: [],
      disclaimer:
        "الوضع المحلي: التحليل بقواعد درعك داخل الخادم — لم يُرسل أي جزء من محتواك لأي خدمة خارجية. فعّل «المعالجة الخارجية» للحصول على إثراء لغوي اختياري.",
    } as DetectOutcome;
  }

  const localBrief =
    `نوع الفحص: ${kind === "url" ? "رابط" : kind === "phone" ? "رقم هاتف" : "رسالة"}\n` +
    `نتيجة المحرك المحلي: درجة ${score}/100 وحكم «${verdict === "dangerous" ? "خطر" : verdict === "suspicious" ? "مشبوه" : "آمن على الأرجح"}».\n` +
    `ملاحظات المحرك المحلي: ${base.checks.map((c) => c.detail).join(" | ") || "لا شيء"}\n` +
    `النص/القيمة المفحوصة:\n${content.slice(0, 1500)}`;

  const parsed = await chatJson<{
    summary?: string;
    technique?: string;
    indicators?: unknown;
    advice?: unknown;
    score_adjust?: unknown;
  }>(DETECT_SYSTEM, localBrief, 28_000);

  if (parsed && typeof parsed.summary === "string") {
    recordAiCall("detect", { mode: "ai" });
    aiSummary = sanitizeText(parsed.summary, 600);
    aiTechnique = typeof parsed.technique === "string" ? sanitizeText(parsed.technique, 80) : null;
    aiIndicators = Array.isArray(parsed.indicators)
      ? parsed.indicators.filter((i): i is string => typeof i === "string" && i.trim().length > 0).slice(0, 6).map((i) => sanitizeText(i, 160))
      : [];
    const adj = clampScore(parsed.score_adjust ?? 0, 0);
    const clampedAdj = Math.max(-15, Math.min(15, adj || 0));
    // الدرجة النهائية تظل للمحرك المحلي إلا ضمن نافذة تعديل ±15 من النموذج
    const final = clampScore(score + clampedAdj, score);
    if (final !== score) {
      base.score = final;
      base.verdict = final >= 65 ? "dangerous" : final >= 30 ? "suspicious" : "safe";
    }
    const aiAdvice = Array.isArray(parsed.advice)
      ? parsed.advice.filter((i): i is string => typeof i === "string").slice(0, 4).map((i) => sanitizeText(i, 160))
      : [];
    base.advice = [...base.advice, ...aiAdvice].slice(0, 8);
  }

  const mode: AiMode = aiSummary ? "ai" : "local";
  return {
    mode,
    kind,
    verdict: base.verdict as DetectOutcome["verdict"],
    score: clampScore(base.score, score),
    checks: base.checks,
    positives: base.positives ?? [],
    advice: base.advice ?? [],
    aiSummary,
    aiTechnique,
    aiIndicators,
    disclaimer:
      "هذه النتيجة مؤشرات واحتمالات للتنبيه — وليست حكماً نهائياً أو إثباتاً. الحكم النهائي على أي محتوى يحتاج رأياً بشرياً وسياقاً كاملاً.",
  };
}

/* ═══════════════ 2) تحليل الابتزاز ═══════════════ */

export interface BlackmailIndicator {
  text: string;
  severity: "low" | "medium" | "high" | "critical";
}

export interface BlackmailOutcome {
  mode: AiMode;
  likelihood: RiskLevel;
  probability: number;
  summary: string;
  indicators: BlackmailIndicator[];
  accounts: string[];
  links: string[];
  phones: string[];
  amounts: string[];
  demands: string[];
  urgentActions: string[];
  draftReport: { category: string; description: string; suspectHint: string };
  caveats: string[];
  imageNotes: string[];
  disclaimer: string;
}

interface LocalBlackmailResult {
  score: number;
  matched: LexiconGroup[];
  accounts: string[];
  links: string[];
  phones: string[];
  amounts: string[];
  demands: string[];
}

function localBlackmailScan(text: string): LocalBlackmailResult {
  const matched: LexiconGroup[] = [];
  for (const g of BLACKMAIL_GROUPS) {
    if (groupMatches(text, g)) matched.push(g);
  }
  // درجة = مجموع الأوزان + 10% تصاعد لكل مجموعة إضافية بعد الثالثة
  const sum = matched.reduce((s, g) => s + g.weight, 0);
  const escalation = matched.length > 3 ? (matched.length - 3) * 6 : 0;
  const score = Math.min(100, sum + escalation);

  // استخراج المطالب: جمل تحتوي فعل طلب + مستهدف
  const demands = splitSentences(text)
    .filter((s) => /(أرسل|ارسل|أب?عث|ابعت|حوّل|حول|ادفع|دفع|أعطني|عطني|نفذ|أجري)/.test(s))
    .filter((s) => /(صور|فيديو|مبلغ|ريال|درهم|دولار|أف|فلوس|رصيد|مكالمة|كاميرا|ما.?أقول|الطلبات)/.test(s))
    .slice(0, 5);

  return {
    score,
    matched,
    accounts: extractAccounts(text),
    links: extractUrlsFromText(text).slice(0, 8),
    phones: extractPhonesFromText(text).slice(0, 8),
    amounts: extractAmounts(text),
    demands,
  };
}

function scoreToLikelihood(score: number): RiskLevel {
  if (score >= 70) return "urgent";
  if (score >= 45) return "high";
  if (score >= 20) return "medium";
  return "low";
}

const LEVEL_RANK: Record<RiskLevel, number> = { low: 0, medium: 1, high: 2, urgent: 3 };

export interface BlackmailInput {
  text: string;
  files: Array<{ name: string; mime: string; dataBase64: string }>;
  /** v3.4.3 — موافقة خادمية: false = لا يُرسل أي محتوى لمزوّد نموذج خارجي */
  externalAllowed?: boolean;
}

/** بنية رد نموذج الرؤية — مطابقة لأمر VISION_BLACKMAIL_PROMPT (JSON فقط) */
interface VisionParse {
  content_type?: string;
  extracted_text?: string;
  threats_seen?: unknown;
  entities?: Record<string, unknown>;
  note?: string;
}

export async function runBlackmailAnalysis(input: BlackmailInput): Promise<BlackmailOutcome> {
  const text = sanitizeText(input.text, 6000);

  /* v3.4.3 — إصلاح جوهري: الصورة نفسها تُمرر لنموذج الرؤية بعد تحقق التوقيع،
   * لا اسم الملف ولا وصف نصي مختلق. فشل الرؤية يعني «تعذر التحليل» صراحةً. */
  const imageNotes: string[] = [];
  const ocrTexts: string[] = [];
  const visionEntities: { accounts: string[]; links: string[]; phones: string[]; amounts: string[] } = { accounts: [], links: [], phones: [], amounts: [] };

  for (const f of input.files.slice(0, 3)) {
    if (!f.mime.startsWith("image/")) continue;
    const label = sanitizeText(f.name, 40);
    // وضع الخصوصية المحلي: الرؤية إرسال للخارج أيضاً — لا استدعاء إطلاقاً
    if (input.externalAllowed === false) {
      imageNotes.push(`«${label}»: وضع الخصوصية المحلي مفعّل — الصورة لم تُحلل عبر نموذج الرؤية ولم تُرسل لأي جهة. أكمل بوصف نصي إن أردت.`);
      continue;
    }
    // 1) تحقق حقيقي: توقيع البايتات + النوع المعلن + الحجم — المتنكر يُرفض
    const v = validateUploadFile(f, { maxBytes: 4 * 1024 * 1024, purpose: "vision" });
    if (!v.ok) {
      imageNotes.push(`«${label}»: تعذر تحليل الصورة (${v.reason}) — لن يُفترض لها أي محتوى.`);
      continue;
    }
    // 2) نموذج الرؤية الحقيقي على الصورة الفعلية (data:URI موقّع)
    const raw = v.meta.dataUri ? await visionText(v.meta.dataUri, VISION_BLACKMAIL_PROMPT, 35_000) : null;
    const parsed = raw ? extractJson<VisionParse>(raw) : null;
    if (!parsed || (!sanitizeText(parsed.extracted_text ?? "", 1) && !sanitizeText(parsed.content_type ?? "", 1))) {
      imageNotes.push(`«${label}»: تعذر تحليل الصورة عبر نموذج الرؤية — لا تحليل مختلق؛ أكمل عبر وصف نصي أو صورة أوضح.`);
      continue;
    }
    // 3) النص المستخرج فعلياً (OCR حقيقي) يدخل الفحص المحلي والنموذج
    const extracted = sanitizeText(parsed.extracted_text ?? "", 1500);
    const ctype = sanitizeText(parsed.content_type ?? "", 40);
    const threats = Array.isArray(parsed.threats_seen)
      ? parsed.threats_seen.filter((t): t is string => typeof t === "string" && t.trim().length > 0).slice(0, 4).map((t) => sanitizeText(t, 120))
      : [];
    const parts = [ctype, extracted || "بلا نص مقروء في الصورة", threats.length ? `مؤشرات ظاهرة: ${threats.join(" | ")}` : ""].filter(Boolean);
    imageNotes.push(`«${label}»: ${parts.join(" — ")}`);
    if (extracted) ocrTexts.push(extracted);
    // كيانات استخرجها نموذج الرؤية من الصورة — تُدمج مع الاستخراج المحلي
    const ent = (parsed.entities ?? {}) as Record<string, unknown>;
    const pushEnt = (arr: string[], val: unknown) => {
      if (Array.isArray(val)) arr.push(...val.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 4).map((x) => sanitizeText(x, 120)));
    };
    pushEnt(visionEntities.accounts, ent.accounts);
    pushEnt(visionEntities.links, ent.links);
    pushEnt(visionEntities.phones, ent.phones);
    pushEnt(visionEntities.amounts, ent.amounts);
  }

  // ملفات نصية: نضيف محتواها إلى النص المفحوص (حد 8KB لكل ملف)
  for (const f of input.files.slice(0, 3)) {
    if (f.mime === "text/plain" || f.mime === "application/json") {
      try {
        const decoded = Buffer.from(f.dataBase64, "base64").toString("utf-8").slice(0, 8000);
        if (decoded.trim()) ocrTexts.push(decoded);
      } catch {
        /* تجاهل ملفات تالفة */
      }
    }
  }

  // الفحص المحلي على النص + النص المستخرج من الصور فعلياً (حرفياً لا وصفه)
  const combinedText = [text, ...ocrTexts].join("\n").slice(0, 9000);
  const local = localBlackmailScan(combinedText);
  // دمج كيانات الرؤية مع الاستخراج المحلي
  local.accounts = dedupe([...local.accounts, ...visionEntities.accounts]);
  local.links = dedupe([...local.links, ...visionEntities.links]);
  local.phones = dedupe([...local.phones, ...visionEntities.phones]);
  local.amounts = dedupe([...local.amounts, ...visionEntities.amounts]);
  const localLikelihood = scoreToLikelihood(local.score);

  // النموذج اللغوي: يقرأ السياق كاملاً
  const payload =
    `المحتوى المفحوص (رسائل/وصف):\n${text || "(بدون نص)"}\n\n` +
    (imageNotes.length ? `وصف الملفات المرفقة:\n${imageNotes.join("\n")}\n\n` : "") +
    `نتيجة المحرك المحلي: درجة ${local.score}/100، تصنيف مبدئي «${LEVEL_LABELS[localLikelihood]}»، ` +
    `مجموعات معجمية مطابقة: ${local.matched.map((m) => m.label).join("، ") || "لا شيء"}، ` +
    `استخراج محلي — حسابات: ${local.accounts.join("، ") || "لا شيء"} | روابط: ${local.links.join("، ") || "لا شيء"} | أرقام: ${local.phones.join("، ") || "لا شيء"} | مبالغ: ${local.amounts.join("، ") || "لا شيء"}`;

  // v3.4.3 — بلا موافقة على المعالجة الخارجية: المحرك المحلي حصراً، ونموذج
  // الرؤية نفسه لا يُستدعى (رؤية الصور إرسال للخارج أيضاً) — صدق كامل.
  if (input.externalAllowed === false) {
    const indicators: BlackmailIndicator[] = local.matched.map((g) => ({ text: g.note, severity: g.severity }));
    return {
      mode: "local",
      likelihood: localLikelihood,
      probability: Math.max(8, Math.min(92, local.score)),
      summary:
        local.matched.length > 0
          ? `وجد المحرك المحلي ${local.matched.length} من مجموعة المؤشرات المعروفة (${local.matched.map((m) => m.label).join("، ")}). `
          : "لم يجد المحرك المحلي مؤشرات ابتزاز معروفة في هذا المحتوى. ",
      indicators,
      accounts: local.accounts,
      links: local.links,
      phones: local.phones,
      amounts: local.amounts,
      demands: local.demands,
      urgentActions: buildLocalUrgentActions(localLikelihood),
      draftReport: buildLocalDraft(combinedText, local),
      caveats: [
        "وضع الخصوصية المحلي: لم يُرسل أي جزء من محتواك لأي خدمة خارجية — التحليل بقواعد معجمية محلية (وضع تجريبي).",
        "النتيجة مؤشرات احتمالية ولا تؤكد وقوع جريمة — التقدير النهائي لفريق بشري.",
      ],
      imageNotes,
      disclaimer: DISCLAIMER,
    };
  }

  const parsed = await chatJson<Record<string, unknown>>(BLACKMAIL_ANALYZE_SYSTEM, payload, 34_000);

  if (!parsed) {
    // الوضع المحلي الكامل — صادق وواضح
    const indicators: BlackmailIndicator[] = local.matched.map((g) => ({ text: g.note, severity: g.severity }));
    return {
      mode: "local",
      likelihood: localLikelihood,
      probability: Math.max(8, Math.min(92, local.score)),
      summary:
        local.matched.length > 0
          ? `وجد المحرك المحلي ${local.matched.length} من مجموعة المؤشرات المعروفة (${local.matched.map((m) => m.label).join("، ")}). `
          : "لم يجد المحرك المحلي مؤشرات ابتزاز معروفة في هذا المحتوى. ",
      indicators,
      accounts: local.accounts,
      links: local.links,
      phones: local.phones,
      amounts: local.amounts,
      demands: local.demands,
      urgentActions: buildLocalUrgentActions(localLikelihood),
      draftReport: buildLocalDraft(combinedText, local),
      caveats: [
        "هذا تحليل بقواعد معجمية محلية (وضع تجريبي) وليس نموذج ذكاء اصطناعي توليدياً.",
        "النتيجة مؤشرات احتمالية ولا تؤكد وقوع جريمة — التقدير النهائي لفريق بشري.",
      ],
      imageNotes,
      disclaimer: DISCLAIMER,
    };
  }

  // دمج نتيجة النموذج مع المحلي — نأخذ الأشد دوماً (أمان أولوية)
  const aiLikelihood = normalizeLevel(parsed.likelihood);
  const likelihood = LEVEL_RANK[aiLikelihood] >= LEVEL_RANK[localLikelihood] ? aiLikelihood : localLikelihood;
  const probability = clampScore(parsed.probability, Math.max(10, local.score));

  const rawIndicators = Array.isArray(parsed.indicators) ? parsed.indicators : [];
  const aiIndicators: BlackmailIndicator[] = rawIndicators
    .map((i) => {
      const obj = i as Record<string, unknown>;
      return {
        text: sanitizeText(String(obj?.text ?? ""), 200),
        severity: normalizeSeverity(obj?.severity),
      };
    })
    .filter((i) => i.text.length > 0)
    .slice(0, 10);
  // إضافة مؤشرات المحرك المحلي التي لم يذكرها النموذج
  for (const g of local.matched) {
    if (!aiIndicators.some((i) => i.text.includes(g.label))) {
      aiIndicators.push({ text: g.note, severity: g.severity });
    }
  }

  const strArr = (v: unknown, max: number): string[] =>
    Array.isArray(v)
      ? v.filter((i): i is string => typeof i === "string" && i.trim().length > 0).slice(0, max).map((i) => sanitizeText(i, 160))
      : [];

  const draft = (parsed.draft_report ?? {}) as Record<string, unknown>;
  const caveats = strArr(parsed.caveats, 4);
  caveats.push("النتيجة مؤشرات واحتمالات — التحليل لا يؤكد وقوع جريمة ولا يغني عن تقدير فريق بشري.");

  return {
    mode: "ai",
    likelihood,
    probability,
    summary: sanitizeText(String(parsed.summary ?? ""), 800) || "تم التحليل.",
    indicators: aiIndicators,
    accounts: dedupe([...(strArr(parsed.accounts, 8)), ...local.accounts]),
    links: dedupe([...(strArr(parsed.links, 8)), ...local.links]),
    phones: dedupe([...(strArr(parsed.phones, 8)), ...local.phones]),
    amounts: dedupe([...(strArr(parsed.amounts, 8)), ...local.amounts]),
    demands: strArr(parsed.demands, 5).length ? strArr(parsed.demands, 5) : local.demands,
    urgentActions: strArr(parsed.urgent_actions, 6).length ? strArr(parsed.urgent_actions, 6) : buildLocalUrgentActions(likelihood),
    draftReport: {
      category: normalizeDraftCategory(String(draft.category ?? ""), local),
      description: sanitizeText(String(draft.description ?? ""), 1200) || localDraftDescription(local, combinedText),
      suspectHint: sanitizeText(String(draft.suspectHint ?? ""), 120) || [...local.accounts, ...local.links].slice(0, 2).join(" / ") || "",
    },
    caveats: [...new Set(caveats)].slice(0, 4),
    imageNotes,
    disclaimer: DISCLAIMER,
  };
}

/* ═══════════════ 3) تقييم الخطورة (تصنيف البلاغات) ═══════════════ */

export interface RiskFactor {
  label: string;
  note: string;
  weight: number;
}

export interface RiskOutcome {
  mode: AiMode;
  level: RiskLevel;
  score: number;
  summary: string;
  factors: RiskFactor[];
  advice: string[];
  disclaimer: string;
}

/** محرك التقييم المحلي — يُستخدم أيضاً لحظة حفظ أي بلاغ ابتزاز (بلا LLM ليكون فورياً) */
export function localRiskAssessment(description: string, category?: string): RiskOutcome {
  const text = sanitizeText(description, 4000);
  const factors: RiskFactor[] = [];

  const add = (cond: boolean, label: string, note: string, weight: number) => {
    if (cond) factors.push({ label, note, weight });
  };

  const harm = groupMatches(text, BLACKMAIL_GROUPS.find((g) => g.id === "harm")!);
  const publish = groupMatches(text, BLACKMAIL_GROUPS.find((g) => g.id === "publication")!);
  const sexual = groupMatches(text, BLACKMAIL_GROUPS.find((g) => g.id === "sexual_demand")!);
  const financial = groupMatches(text, BLACKMAIL_GROUPS.find((g) => g.id === "financial")!);
  const account = groupMatches(text, BLACKMAIL_GROUPS.find((g) => g.id === "account")!);
  const impersonation = groupMatches(text, BLACKMAIL_GROUPS.find((g) => g.id === "impersonation")!);
  const coercion = groupMatches(text, BLACKMAIL_GROUPS.find((g) => g.id === "coercion")!);

  add(harm, "تهديد بالأذى الجسدي أو التطفل على المحيط", "أعلى أولوية ممكنة — يتجاوز الرقمي إلى السلامة البدنية.", 40);
  add(publish, "تهديد بنشر محتوى", "مؤشر ابتزاز نشط يتطلب تدخلاً سريعاً.", 30);
  add(sexual, "مطالبة بمحتوى حميم", "نمط ابتزاز جنسي — خطر تصاعد سريع.", 28);
  add(financial, "مطالبة مالية", "ابتزاز مالي أو نصب نشط.", 22);
  add(account, "إشارات اختراق أو امتلاك بيانات", "احتمال تسريب بيانات شخصية.", 16);
  add(impersonation, "انتحال جهة أو شخصية", "يستهدف ضحايا متعددين غالباً.", 14);
  add(coercion, "ضغط وإلحاح زمني", "أسلوب ضغط يقلّص فرص التفكير السليم.", 10);

  // تصنيف البلاغ نفسه يضيف ملاحظة علوية
  if (category) {
    if (category.includes("تهديدات مباشرة")) factors.push({ label: "نوع البلاغ: تهديدات مباشرة", note: "تصنيف صاحب البلاغ يتقاطع مع مؤشرات نصية.", weight: 12 });
    else if (category.includes("حميم")) factors.push({ label: "نوع البلاغ: تهديد بنشر محتوى حميم", note: "من الأنواع ذات الأولوية العالية في المراجعة.", weight: 18 });
    else if (category.includes("ابتزاز مالي")) factors.push({ label: "نوع البلاغ: ابتزاز مالي", note: "يتطلب تدخلاً قبل توسع المطالب.", weight: 14 });
    else if (category.includes("اختراق")) factors.push({ label: "نوع البلاغ: اختراق حساب", note: "قد يتسلسل إلى ابتزاز بالبيانات المسروقة.", weight: 12 });
    else if (category.includes("انتحال")) factors.push({ label: "نوع البلاغ: انتحال شخصية", note: "يتطلب إزالة الحسابات المزيّفة وتوثيقها.", weight: 10 });
  }

  const score = Math.min(100, factors.reduce((s, f) => s + f.weight, 0));
  const level: RiskLevel = score >= 70 ? "urgent" : score >= 45 ? "high" : score >= 20 ? "medium" : "low";

  const summary =
    level === "urgent"
      ? "حالة عاجلة على الأرجح — مؤشرات تهديد جسدي أو تطفل على المحيط تقتضي أولوية مراجعة قصوى."
      : level === "high"
        ? "حالة مرتفعة الخطورة — مؤشرات ابتزاز نشطة تستحق مراجعة خلال أولوية قريبة."
        : level === "medium"
          ? "حالة متوسطة — مؤشرات تحرش أو ضغط تستحق متابعة منتظمة."
          : "مؤشرات ضعيفة أو وصف عام — مراجعة عادية دون أولوية خاصة.";

  const advice =
    level === "urgent"
      ? ["أعطِ الحالة أولوية قراءة فورية.", "إن ظهر خطر بدني فأوصِ صاحب البلاغ بالتواصل مع الجهات الأمنية المحلية.", "اطلب أدلة إضافية من خزانته إن وافق."]
      : level === "high"
        ? ["راجع الحالة خلال أول يوم.", "اطلب لقطات داعمة إن لزم.", "ذكّر صاحب البلاغ بقواعد «لا تدفع / لا تنفذ»."]
        : ["أدرج الحالة في قائمة المراجعة العادية.", "راقب تكرار التواصل من المشتبه به."];

  return {
    mode: "local",
    level,
    score,
    summary,
    factors: factors.slice(0, 8),
    advice,
    disclaimer: RISK_DISCLAIMER,
  };
}

export async function runRiskAssessment(
  description: string,
  category?: string,
  platform?: string,
  /** v3.4.6 — افتراضي false: بلا موافقة صريحة لا يغادر وصف الحالة الخادم */
  externalAllowed = false,
): Promise<RiskOutcome> {
  const local = localRiskAssessment(description, category);
  if (!externalAllowed) {
    recordAiReject("assess", "consent-local");
    recordAiCall("assess", { mode: "local" });
    return { ...local, mode: "local" };
  }

  const payload =
    `نوع الحالة: ${sanitizeText(category ?? "غير محدد", 60)}\n` +
    `المنصة: ${sanitizeText(platform ?? "غير محددة", 60)}\n` +
    `نتيجة المحرك المحلي: مستوى «${LEVEL_LABELS[local.level]}» بدرجة ${local.score}، العوامل: ${local.factors.map((f) => `${f.label} (+${f.weight})`).join("، ") || "لا شيء"}\n` +
    `وصف الحالة:\n${sanitizeText(description, 2500)}`;

  const parsed = await chatJson<Record<string, unknown>>(ASSESS_SYSTEM, payload, 28_000);
  if (!parsed) {
    recordAiReject("assess", "external-failed");
    recordAiCall("assess", { mode: "local" });
    return local;
  }
  recordAiCall("assess", { mode: "ai" });

  const aiLevel = normalizeLevel(parsed.level);
  const level = LEVEL_RANK[aiLevel] >= LEVEL_RANK[local.level] ? aiLevel : local.level;
  const rawFactors = Array.isArray(parsed.factors) ? parsed.factors : [];
  const factors: RiskFactor[] = rawFactors
    .map((f) => {
      const obj = f as Record<string, unknown>;
      return {
        label: sanitizeText(String(obj?.label ?? ""), 90),
        note: sanitizeText(String(obj?.note ?? ""), 160),
        weight: Math.max(5, Math.min(40, Number(obj?.weight) || 10)),
      };
    })
    .filter((f) => f.label)
    .slice(0, 8);

  return {
    mode: "ai",
    level,
    score: clampScore(parsed.score, local.score),
    summary: sanitizeText(String(parsed.summary ?? ""), 500) || local.summary,
    factors: factors.length ? factors : local.factors,
    advice: Array.isArray(parsed.advice)
      ? (parsed.advice as unknown[]).filter((i): i is string => typeof i === "string").slice(0, 4).map((i) => sanitizeText(i, 160))
      : local.advice,
    disclaimer: RISK_DISCLAIMER,
  };
}

/* ═══════════════ 4) دليل الحماية الشخصية ═══════════════ */

export interface GuideOutcome {
  mode: AiMode;
  scenario: string;
  title: string;
  intro: string;
  steps: GuidePlaybook["steps"];
  warnings: string[];
  resources: string[];
  disclaimer: string;
}

export async function runProtectionGuide(
  situation: string,
  details?: string,
  /** v3.4.6 — افتراضي false: بلا موافقة صريحة لا يغادر وصف الحالة الخادم */
  externalAllowed = false,
): Promise<GuideOutcome> {
  const playbook = matchPlaybook(`${situation} ${details ?? ""}`);
  if (!externalAllowed) {
    recordAiReject("guide", "consent-local");
    recordAiCall("guide", { mode: "local" });
    return {
      mode: "local",
      scenario: playbook.id,
      title: playbook.title,
      intro: playbook.intro,
      steps: playbook.steps,
      warnings: playbook.warnings,
      resources: DEFAULT_RESOURCES(playbook),
      disclaimer: GUIDE_DISCLAIMER,
    };
  }
  const userPayload =
    `السيناريو: ${playbook.title}\n` +
    `وصف المستخدم للحالة: ${sanitizeText(situation, 800)}\n` +
    (details?.trim() ? `تفاصيل إضافية: ${sanitizeText(details, 1500)}\n` : "") +
    `الدليل الجاهز من قاعدة معرفة المنصة (JSON):\n${JSON.stringify({ steps: playbook.steps, warnings: playbook.warnings })}`;

  const parsed = await chatJson<Record<string, unknown>>(GUIDE_SYSTEM, userPayload, 28_000);
  if (!parsed) {
    recordAiReject("guide", "external-failed");
    recordAiCall("guide", { mode: "local" });
    return {
      mode: "local",
      scenario: playbook.id,
      title: playbook.title,
      intro: playbook.intro,
      steps: playbook.steps,
      warnings: playbook.warnings,
      resources: DEFAULT_RESOURCES(playbook),
      disclaimer: GUIDE_DISCLAIMER,
    };
  }
  recordAiCall("guide", { mode: "ai" });

  const steps = Array.isArray(parsed.steps)
    ? (parsed.steps as unknown[])
        .map((s) => {
          const obj = s as Record<string, unknown>;
          return { title: sanitizeText(String(obj?.title ?? ""), 90), detail: sanitizeText(String(obj?.detail ?? ""), 300) };
        })
        .filter((s) => s.title && s.detail)
        .slice(0, 8)
    : [];

  // حماية الجوهر: إن حذف النموذج الخطوات الحاسمة نعيدها من الدليل المحلي
  const criticalTitles = playbook.steps.map((s) => s.title);
  const merged = [...steps];
  for (const t of criticalTitles) {
    const key = t.slice(0, 8);
    if (!merged.some((s) => s.title.includes(key))) {
      merged.push(playbook.steps.find((s) => s.title === t)!);
    }
  }

  return {
    mode: "ai",
    scenario: playbook.id,
    title: sanitizeText(String(parsed.title ?? ""), 90) || playbook.title,
    intro: sanitizeText(String(parsed.intro ?? ""), 700) || playbook.intro,
    steps: merged.slice(0, 8),
    warnings: Array.isArray(parsed.warnings)
      ? (parsed.warnings as unknown[]).filter((i): i is string => typeof i === "string").slice(0, 4).map((i) => sanitizeText(i, 200))
      : playbook.warnings,
    resources: Array.isArray(parsed.resources)
      ? (parsed.resources as unknown[]).filter((i): i is string => typeof i === "string").slice(0, 6).map((i) => sanitizeText(i, 160))
      : DEFAULT_RESOURCES(playbook),
    disclaimer: GUIDE_DISCLAIMER,
  };
}

/* ═══════════════ 5) المساعد — مسار احتياطي محلي ═══════════════ */

export function localAssistantAnswer(history: Array<{ role: "user" | "assistant"; content: string }>): string {
  const last = [...history].reverse().find((m) => m.role === "user")?.content ?? "";
  const text = sanitizeText(last, 1000);
  if (!text) return ASSISTANT_FALLBACK_ANSWER;
  for (const entry of ASSISTANT_KNOWLEDGE) {
    if (entry.keywords.test(text)) return entry.answer;
  }
  return ASSISTANT_FALLBACK_ANSWER;
}

/* ═══════════════ 6) التحليل الأمني الشامل ═══════════════ */

export interface AnalysisWeakness {
  title: string;
  detail: string;
  severity: "low" | "medium" | "high";
}

export interface SecurityAnalysisOutcome {
  mode: AiMode;
  /** المحرك الذي أجاب فعلاً — zai أو openai أو local (قاعدة المعرفة المحلية) */
  engine: EngineUsed | "local";
  /** ملاحظة صادقة اختيارية (مثل: مفتاح OpenAI غير مضبوط — استُخدم المحرك المحلي) */
  note?: string;
  executive_summary: string;
  weaknesses: AnalysisWeakness[];
  threats: Array<{ title: string; detail: string }>;
  recommendations: Array<{ title: string; detail: string }>;
  tools: Array<{ name: string; purpose: string }>;
  response_basics: string[];
  compliance: Array<{ standard: string; why: string }>;
  caveats: string[];
  disclaimer: string;
}

export const ANALYSIS_DISCLAIMER =
  "هذا تحليل استشاري مبني على وصفك فقط — ليس فحصاً فعلياً لنظامك ولا يغني عن تقييم ميداني متخصص.";

const ANALYSIS_PROFILES: Array<{ match: RegExp; label: string; weaknesses: AnalysisWeakness[]; threats: string[] }> = [
  {
    match: /(ويب|موقع|تطبيق ويب|ويب سيرفر|خادم ويب|api)/i,
    label: "نظام ويب / خدمة إنترنت",
    weaknesses: [
      { title: "مدخلات المستخدم غير المرشّحة", detail: "أي نموذج إدخال غير مفلتر قد يفتح الباب لحقن SQL أو XSS — من أشيع بوابات اختراق تطبيقات الويب.", severity: "high" },
      { title: "جلسات ومصادقة بلا حماية كافية", detail: "غياب المصادقة متعددة العوامل أو انتهاء الجلسات الآلي يسهّل سرقة الحسابات.", severity: "medium" },
      { title: "ترويسات أمان ناقصة", detail: "غياب ترويسات مثل CSP وHSTS يوسّع سطح الهجوم لهجمات المتصفح.", severity: "medium" },
    ],
    threats: ["التصيد الموجه لمستخدمي الخدمة مع صفحات دخول مزيفة", "استغلال ثغرات المكوّنات القديمة في الخادم أو المكتبات"],
  },
  {
    match: /(شبكة|راوتر|واي فاي|wifi|سيرفر محلي|مجلس|مكتب|مؤسسة)/i,
    label: "شبكة مؤسسية / محلية",
    weaknesses: [
      { title: "أجهزة على الشبكة بكلمات مرور افتراضية", detail: "الراوترات وأجهزة الشبكة الافتراضية كلماتها أول ما تجربه أدوات الاختراق الآلية.", severity: "high" },
      { title: "عدم فصل الشبكات", detail: "شبكة واحدة تخلط الأجهزة الإدارية والزوار يسمح بانتقال الاختراق جانبياً.", severity: "medium" },
      { title: "لا مراقبة للسجلات", detail: "بدون مراجعة سجلات الشبكة قد يستمر الاختراق أسابيع دون كشف.", severity: "medium" },
    ],
    threats: ["فحص خارجي للأجهزة المكشوفة ثم استغلال خدمات قديمة", "هندسة اجتماعية على الموظفين للوصول لبيانات الدخول"],
  },
  {
    match: /(حساب|انستغرام|واتساب|تيليجرام|فيسبوك|منصات التواصل)/i,
    label: "حسابات ومنصات تواصل",
    weaknesses: [
      { title: "حماية بلا تحقق بخطوتين", detail: "الحساب دون تحقق بخطوتين يُستعاد بسهولة عبر إعادة تعيين كلمة المرور.", severity: "high" },
      { title: "بريد الاستعادة مكشوف", detail: "إن كان بريد الاستعادة معروضاً في الملف فأنت تدلّ المهاجم على الباب الخلفي.", severity: "medium" },
    ],
    threats: ["انتحال حسابك لإحالة أصدقائك على روابط تصيد", "تهديد بنشر محتوى بعد هجوم إعادة تعيين بيانات الدخول"],
  },
];

function localAnalysisFor(target: string): SecurityAnalysisOutcome {
  const text = sanitizeText(target, 600).toLowerCase();
  const profile = ANALYSIS_PROFILES.find((p) => p.match.test(text)) ?? null;
  const weaknesses: AnalysisWeakness[] = profile?.weaknesses ?? [
    { title: "مخزون أجهزة وخدمات غير موثق", detail: "لا يمكن حماية ما لا تعرف وجوده — ابدأ بتوثيق كل الأجهزة والخدمات والحسابات.", severity: "medium" },
    { title: "كلمات مرور مشتركة أو معاد استخدامها", detail: "إعادة استخدام كلمات المرور تسمح بتسرب من خدمة صغيرة إلى حساباتك الأهم.", severity: "high" },
    { title: "غياب النسخ الاحتياطية المجرّبة", detail: "نسخة احتياطية لم تُجرّب استعادتها ليست حماية حقيقية من الفقد أو الفدية.", severity: "medium" },
  ];
  return {
    mode: "local",
    engine: "local",
    executive_summary: `بناء على وصفك (${sanitizeText(target, 120)})قدّرنا أن البيئة الأقرب هي: ${profile?.label ?? "بيئة رقمية عامة"}. أبرز ما يحتاج انتباهك: تثبيت أساسيات الحماية (تحديث، تحقق بخطوتين، نسخ احتياطي) قبل التوسع بإجراءات متقدمة.`,
    weaknesses,
    threats: (profile?.threats ?? ["محاولات تصيد تستهدف مستخدمي هذه البيئة", "استغلال إعدادات افتراضية أو أنظمة قديمة غير محدثة"]).map((t) => ({ title: t, detail: "مؤشر عام مبني على نوع البيئة — حدّد الوصف بتفاصيل أكثر لتحليل أدق." })),
    recommendations: [
      { title: "فعّل المصادقة متعددة العوامل", detail: "لجميع الحسابات الإدارية والخدمات الحرجة — أقوى حماية مفردة بأقل تكلفة." },
      { title: "ثبّت التحديثات الأمنية فور صدورها", detail: "لنظام التشغيل والتطبيقات والمكتبات — أغلب الاختراقات تستغل ثغرات لها تحديث متاح." },
      { title: "وحدّ الصلاحيات لكل حساب", detail: "كل خدمة تعمل بأقل صلاحية كافية، ولا حساب إداري للاستخدام اليومي." },
      { title: "جهّز نسخاً احتياطية مجرّبة", detail: "قاعدة 3-2-1: ثلاث نسخ، وسيطين مختلفين، ونسخة خارج الموقع — وجرّب الاستعادة دورياً." },
      { title: "ارصد الأنشطة الغريبة", detail: "فعّل تنبيهات الدخول المشبوه وراجع السجلات دورياً." },
    ],
    tools: [
      { name: "Nmap", purpose: "رصد المنافذ والخدمات المكشوفة على أجهزتك ومعرفة ما يراه الغريب عنها." },
      { name: "Wireshark", purpose: "تحليل حركة الشبكة للبحث عن اتصالات غير مألوفة." },
      { name: "Nessus / OpenVAS", purpose: "مسح دوري للثغرات المعروفة في الأجهزة والخدمات." },
    ],
    response_basics: [
      "افصل الجهاز أو الخدمة المتأثرة عن الشبكة دون إطفائها إن أمكن (لحفظ الذاكرة كدليل).",
      "غيّر كلمات المرور من جهاز آخر نظيف وابدأ بالحسابات الأهم.",
      "وثّق ما حدث بالتاريخ واللقطات قبل أي تنظيف.",
      "حدّث وفحص الأجهزة بأداة موثوقة ثم أعد الخدمة تدريجياً مع المراقبة.",
    ],
    compliance: [
      { standard: "OWASP Top 10", why: "قائمة أشيع ثغرات تطبيقات الويب — نقطة بداية مثالية لأي خدمة ويب." },
      { standard: "CIS Controls", why: "ضوابط عملية مرقمة تناسب المؤسسات الصغيرة والمتوسطة دون تعقيد." },
    ],
    caveats: ["التحليل مبني على وصف مختصر — كلما زادت التفاصيل ازدادت الدقة.", "لا توجد اتصال فعلي بأنظمتك — الأداة لا ترى شبكتك ولا أجهزتك."],
    disclaimer: ANALYSIS_DISCLAIMER,
  };
}

export async function runSecurityAnalysis(
  target: string,
  pref: EnginePref = "auto",
  /** v3.4.6 — افتراضي false: بلا موافقة صريحة لا يغادر وصف البيئة الخادم */
  externalAllowed = false,
): Promise<SecurityAnalysisOutcome> {
  if (!externalAllowed) {
    recordAiReject("analysis", "consent-local");
    recordAiCall("analysis", { mode: "local" });
    return { ...localAnalysisFor(target), note: "الوضع المحلي: لم يُرسل أي جزء من وصفك لأي خدمة خارجية — فعّل المعالجة الخارجية لإثراء اختياري." };
  }
  const payload = `وصف المستخدم للنظام/البيئة المراد تحليلها أمنياً:\n${sanitizeText(target, 2000)}`;
  const res = await chatJsonE<Record<string, unknown>>(SECURITY_ANALYSIS_SYSTEM, payload, 34_000, pref);
  if (!res) {
    recordAiReject("analysis", "external-failed");
    recordAiCall("analysis", { mode: "local" });
    return { ...localAnalysisFor(target), ...(pref === "openai" ? { note: openaiUnavailableNote() } : {}) };
  }
  recordAiCall("analysis", { mode: "ai" });

  const pickStrArr = (v: unknown, max: number, len: number) =>
    Array.isArray(v) ? (v as unknown[]).filter((i): i is string => typeof i === "string").slice(0, max).map((i) => sanitizeText(i, len)) : [];
  const pickObjArr = (v: unknown, keys: Record<string, number>) =>
    Array.isArray(v)
      ? (v as unknown[])
          .map((o) => {
            const obj = o as Record<string, unknown>;
            const out: Record<string, string> = {};
            for (const [k, len] of Object.entries(keys)) out[k] = sanitizeText(String(obj?.[k] ?? ""), len);
            return out;
          })
          .filter((o) => Object.values(o).some((s) => s.length > 0))
          .slice(0, 8)
      : [];

  const weaknesses = pickObjArr(res.data.weaknesses, { title: 120, detail: 400, severity: 10 }).map((w) => ({
    title: w.title,
    detail: w.detail,
    severity: (w.severity === "high" || w.severity === "medium" ? w.severity : "low") as AnalysisWeakness["severity"],
  }));
  if (weaknesses.length === 0) return { ...localAnalysisFor(target), ...(pref === "openai" ? { note: openaiFailedNote() } : {}) };

  return {
    mode: "ai",
    engine: res.engine,
    executive_summary: sanitizeText(String(res.data.executive_summary ?? ""), 900) || localAnalysisFor(target).executive_summary,
    weaknesses,
    threats: pickObjArr(res.data.threats, { title: 140, detail: 400 }).map((t) => ({ title: t.title, detail: t.detail })),
    recommendations: pickObjArr(res.data.recommendations, { title: 120, detail: 400 }).map((r) => ({ title: r.title, detail: r.detail })),
    tools: pickObjArr(res.data.tools, { name: 60, purpose: 220 }).map((t) => ({ name: t.name, purpose: t.purpose })),
    response_basics: pickStrArr(res.data.response_basics, 6, 240),
    compliance: pickObjArr(res.data.compliance, { standard: 80, why: 240 }).map((c) => ({ standard: c.standard, why: c.why })),
    caveats: pickStrArr(res.data.caveats, 4, 240),
    disclaimer: ANALYSIS_DISCLAIMER,
  };
}

/** ملاحظات صادقة عند طلب OpenAI وعدم توفره — تُعرض في الواجهة كما هي */
export function openaiUnavailableNote(): string {
  return "لم يُضبط مفتاح OPENAI_API_KEY على الخادم بعد — أُنجزت النتيجة بالمحرك المتاح مع الإعلان عنه بصدق. أضف المفتاح إلى بيئة الخادم لتفعيل GPT.";
}
export function openaiFailedNote(): string {
  return "تعذّر الاتصال بخدمة OpenAI (مفتاح مضبوط لكن الطلب فشل) — أُنجزت النتيجة بالمحرك البديل مع الإعلان عنه.";
}

/* ═══════════════ 7) مولّد خطة الاستجابة للحوادث ═══════════════ */

export interface IncidentPhase {
  name: string;
  objective: string;
  steps: Array<{ title: string; detail: string }>;
}

export interface IncidentPlanOutcome {
  mode: AiMode;
  /** المحرك الذي أجاب فعلاً — zai أو openai أو local (قاعدة المعرفة المحلية) */
  engine: EngineUsed | "local";
  /** ملاحظة صادقة اختيارية عند عدم توفر المحرك المطلوب */
  note?: string;
  title: string;
  summary: string;
  phases: IncidentPhase[];
  urgent_first: string[];
  mistakes_to_avoid: string[];
  evidence_tips: string[];
  caveats: string[];
  disclaimer: string;
}

export const INCIDENT_DISCLAIMER =
  "خطة إرشادية عامة مبنية على وصفك — ليست تشخيصاً للحادث، وفي الأخطر تواصل مع الجهات الأمنية المحلية.";

const INCIDENT_STEP_LABELS = ["الاكتشاف والتحليل", "الاحتواء", "الاستئصال", "الاستعادة", "ما بعد الحادث والدروس"];

function localIncidentPlan(incidentType: string, systemDetails?: string): IncidentPlanOutcome {
  const text = `${incidentType} ${systemDetails ?? ""}`.toLowerCase();
  const isExtortion = /(ابتزاز|تهديد|نشر|صور|اختراق حساب)/.test(text);
  const isMalware = /(فيروس|برمجية|فدية|رانسوم|خبيثة|تروجان|تجسس)/.test(text);
  const isPhish = /(تصيد|رسالة مشبوهة|رابط|احتيال|نصب)/.test(text);

  const stepsFor = (phase: string): IncidentPhase["steps"] => {
    if (phase === "الاكتشاف والتحليل")
      return [
        { title: "وثّق ما حدث", detail: `اكتب تسلسل الأحداث بالتاريخ والوقت: ما ظهر لك أولاً${isPhish ? "، وأي رسالة أو رابط سبق المشكلة" : "، وما تغيّر على الأنظمة"}.` },
        { title: "حدد نطاق التأثر", detail: `قائمة بالحسابات والأجهزة والبيانات ${isExtortion ? "التي يملك المهاجم منها أو يهددها" : "المتاحة للجهاز أو الحساب المتأثر"}.` },
        { title: "اجمع الأدلة كما هي", detail: "لقطات شاشة وملفات وسجلات دون تعديل أو حذف — ستساعد في التحليل والبلاغ." },
      ];
    if (phase === "الاحتواء")
      return [
        { title: "افصل المتأثر", detail: "أخرج الجهاز من الشبكة أو أوقف الحساب المتأثر مؤقتاً من جهاز آخر نظيف." },
        { title: "غيّر بيانات الدخول", detail: "ابدأ من الحسابات الحرجة (البريد أولاً) من جهاز موثوق، وفعّل التحقق بخطوتين." },
        ...(isExtortion ? [{ title: "لا تستجب للمطالب", detail: "لا تدفع ولا تفاوض ولا ترسل أي محتوى — الضغط يزيد عادة ولا ينتهي بأول طلب." }] : []),
      ];
    if (phase === "الاستئصال")
      return [
        { title: "أزل الضرر", detail: isMalware ? "افحص الجهاز بأداة موثوقة محدثة، وإن استمر الشك فالخيار الأنظف إعادة التثبيت من نسخة موثوقة." : "راجع إعدادات الحساب: أجهزة مسجلة، جلسات نشطة، بريد استعادة، تفويضات تطبيقات خارجية." },
        { title: "أغلق باب العودة", detail: "سدّ الثغرة التي سمحت بالوصول: تحديث، إغلاق منفذ، إلغاء صلاحية زائدة." },
      ];
    if (phase === "الاستعادة")
      return [
        { title: "أعد التشغيل من موثوق", detail: "استعد البيانات من نسخة احتياطية سليمة أو أعد بناء النظام ثم أعد الخدمة تدريجياً." },
        { title: "راقب عن قرب", detail: "بعد الاستعادة راقب التنبيهات والسجلات لأسبوعين — عودة المهاجم شائعة بعد التعافي المبكر." },
      ];
    return [
      { title: "راجع ما حدث", detail: "كيف دخل المهاجم؟ وما الذي كان سيمنعه؟ اكتب الخلاصة كقرار تنفيذي لا كتقرير مدفون." },
      { title: "حدّث الإجراءات", detail: "طبّق دروس الحادث: كلمة مرور سياسة جديدة، تدريب قصير، إعداد تحصين واحد على الأقل." },
    ];
  };

  return {
    mode: "local",
    engine: "local",
    title: `خطة استجابة: ${sanitizeText(incidentType, 80)}`,
    summary: `خطة من خمس مراحل وفق منهجية استجابة الحوادث المعتادة${systemDetails ? `، مبنية على وصفك: ${sanitizeText(systemDetails, 140)}` : ""}. ابدأ بالإجراءات الفورية ثم تدرج بالمراحل بالترتيب.`,
    phases: INCIDENT_STEP_LABELS.map((name) => ({ name, objective: `هدف المرحلة: ${name}`, steps: stepsFor(name) })),
    urgent_first: [
      "افصل/أوقف المتأثر عن الشبكة أو الحساب من جهاز آخر نظيف.",
      "غيّر كلمة مرور البريد الأساسي وفعّل التحقق بخطوتين.",
      "وثّق الأدلة باللقطات قبل أي حذف أو تنظيف.",
    ],
    mistakes_to_avoid: [
      "الحذف المتسرع للمحتوى المشبوه — يحرق الأدلة قبل فهم الضرر.",
      ...(isExtortion ? ["الدفع أو التفاوض مع المُبتزّ — يفتح باب مطالب جديدة."] : []),
      "الاستعانة بأدوات تنظيف مجهولة المصدر بعد الاختراق — قد تزداد الضرر.",
    ],
    evidence_tips: [
      "احفظ لقطات شاشة كاملة تظهر التاريخ والحساب المتفاعل.",
      "لا تعدّل الملفات الأصلية — انسخها واحتفظ بالأصل كما هو.",
      "استخدم خزانة الأدلة في المنصة لحفظ ما يخص ابتزازاً أو احتيالاً بشكل منظم.",
    ],
    caveats: ["الخطة مبنية على وصف مختصر — عدّل الخطوات حسب واقع أنظمتك."],
    disclaimer: INCIDENT_DISCLAIMER,
  };
}

export async function runIncidentPlan(
  incidentType: string,
  systemDetails?: string,
  pref: EnginePref = "auto",
  /** v3.4.6 — افتراضي false: بلا موافقة صريحة لا تغادر تفاصيل الحادث الخادم */
  externalAllowed = false,
): Promise<IncidentPlanOutcome> {
  if (!externalAllowed) {
    recordAiReject("incident", "consent-local");
    recordAiCall("incident", { mode: "local" });
    return { ...localIncidentPlan(incidentType, systemDetails), note: "الوضع المحلي: لم يُرسل أي جزء من تفاصيلك لأي خدمة خارجية — فعّل المعالجة الخارجية لإثراء اختياري." };
  }
  const payload =
    `نوع الحادث: ${sanitizeText(incidentType, 300)}\n` +
    (systemDetails?.trim() ? `تفاصيل النظام/السياق: ${sanitizeText(systemDetails, 2000)}` : "لم تذكر تفاصيل إضافية");
  const res = await chatJsonE<Record<string, unknown>>(INCIDENT_PLAN_SYSTEM, payload, 34_000, pref);
  if (!res) {
    recordAiReject("incident", "external-failed");
    recordAiCall("incident", { mode: "local" });
    return { ...localIncidentPlan(incidentType, systemDetails), ...(pref === "openai" ? { note: openaiUnavailableNote() } : {}) };
  }
  recordAiCall("incident", { mode: "ai" });

  const pickStrArr = (v: unknown, max: number, len: number) =>
    Array.isArray(v) ? (v as unknown[]).filter((i): i is string => typeof i === "string").slice(0, max).map((i) => sanitizeText(i, len)) : [];

  const phases: IncidentPhase[] = Array.isArray(res.data.phases)
    ? (res.data.phases as unknown[])
        .map((p) => {
          const obj = p as Record<string, unknown>;
          return {
            name: sanitizeText(String(obj?.name ?? ""), 60),
            objective: sanitizeText(String(obj?.objective ?? ""), 200),
            steps: Array.isArray(obj?.steps)
              ? (obj.steps as unknown[])
                  .map((s) => {
                    const so = s as Record<string, unknown>;
                    return { title: sanitizeText(String(so?.title ?? ""), 100), detail: sanitizeText(String(so?.detail ?? ""), 320) };
                  })
                  .filter((s) => s.title && s.detail)
                  .slice(0, 6)
              : [],
          };
        })
        .filter((p) => p.name && p.steps.length > 0)
        .slice(0, 5)
    : [];

  // ضمان اكتمال المراحل الخمس: إن نقصت نعيدها من المحرك المحلي
  const local = localIncidentPlan(incidentType, systemDetails);
  if (phases.length < 3) return { ...local, ...(pref === "openai" ? { note: openaiFailedNote() } : {}) };
  for (const label of INCIDENT_STEP_LABELS) {
    if (!phases.some((p) => p.name.includes(label.slice(0, 6)))) {
      const fallbackPhase = local.phases.find((p) => p.name === label);
      if (fallbackPhase) phases.push(fallbackPhase);
    }
  }

  return {
    mode: "ai",
    engine: res.engine,
    title: sanitizeText(String(res.data.title ?? ""), 90) || local.title,
    summary: sanitizeText(String(res.data.summary ?? ""), 600) || local.summary,
    phases,
    urgent_first: pickStrArr(res.data.urgent_first, 4, 220).length ? pickStrArr(res.data.urgent_first, 4, 220) : local.urgent_first,
    mistakes_to_avoid: pickStrArr(res.data.mistakes_to_avoid, 5, 220).length ? pickStrArr(res.data.mistakes_to_avoid, 5, 220) : local.mistakes_to_avoid,
    evidence_tips: pickStrArr(res.data.evidence_tips, 4, 220).length ? pickStrArr(res.data.evidence_tips, 4, 220) : local.evidence_tips,
    caveats: pickStrArr(res.data.caveats, 3, 240).length ? pickStrArr(res.data.caveats, 3, 240) : local.caveats,
    disclaimer: INCIDENT_DISCLAIMER,
  };
}

/* ═══════════════ 8) استخبارات التهديدات ═══════════════ */

export interface ThreatIntelOutcome {
  mode: AiMode;
  /** المحرك الذي أجاب فعلاً — zai أو openai أو local (قاعدة المعرفة المحلية) */
  engine: EngineUsed | "local";
  /** ملاحظة صادقة اختيارية عند عدم توفر المحرك المطلوب */
  note?: string;
  name: string;
  aliases: string[];
  summary: string;
  spread: string[];
  indicators: string[];
  targets: string[];
  mechanism: string[];
  detection: string[];
  protection: string[];
  recent_trends: string[];
  caveats: string[];
  disclaimer: string;
}

export const INTEL_DISCLAIMER =
  "تقرير تعريفي عام من قاعدة معرفة ثابتة — ليس استخبارات لحظية ولا يخص حملة جارية محددة.";

const THREAT_KB: Array<{ match: RegExp; data: Omit<ThreatIntelOutcome, "mode" | "disclaimer" | "caveats" | "engine"> & { name: string } }> = [
  {
    match: /(تصيد|فيشينغ|phishing|رابط مزيف|انتحال جهة)/i,
    data: {
      name: "التصيد الإلكتروني (Phishing)",
      aliases: ["الصيد الاحتيالي", "Fake links"],
      summary: "أسلوب خادع ينتحل هيئة جهة موثوقة (بنك، منصة، جهة حكومية، معروف لك) لدفعك لكشف بيانات الدخول أو البطاقة أو تحويل مال. يعتمد على الاستعجال والخوف أو الطمع أكثر من الاعتماد على تقنية معقدة، وغالباً يكون أول حلقة في اختراق أكبر.",
      spread: ["رسائل SMS وواتساب بروابط قصيرة", "بريد إلكتروني بانتحال جهات معروفة", "حسابات مزيفة في منصات التواصل", "صفحات إعلانية وروابط جوائز"],
      indicators: ["رابط يشبه جهة معروفة بحرف أو كلمة زائدة/مغيرة", "استعجال مصطنع: «حسابك سيُغلق خلال ساعات»", "صفحة دخول تطلب بيانات دون سبب", "طلب رمز التحقق OTP منك رغم أنه لا يجب مشاركته"],
      targets: ["مستخدمو الخدمات المالية والمحافظ الرقمية", "مستخدمو منصات التواصل بكثرة", "المؤسسات عبر موظفيها"],
      mechanism: ["يرسل المهاجم رسالة بذريعة مقنعة ورابطاً", "الصفحة المزيفة تشبه الأصلية وتلتقط بياناتك", "تُستخدم البيانات فوراً لسرقة الحساب أو المال", "قد يُستخدم حسابك لاحقاً لنشر التصيد على معارفك"],
      detection: ["فاحص الروابط في هذه المنصة (قسم الفحص السريع)", "معاينة الرابط قبل النقر ومطابقة النطاق حرفياً", "تطبيقات التصفح الآمن التي تحذر من الصفحات المعروفة"],
      protection: ["لا تنقر روابط الرسائل غير المتوقعة — ادخل للخدمة من تطبيقها أو كتابة عنوانها يدوياً", "لا تشارك رمز التحقق مع أي أحد إطلاقاً", "فعّل التحقق بخطوتين لتخفيف ضرر كشف البيانات", "إن كشفت بياناتك: غيّر كلمة المرور فوراً من الموقع الأصلي وأبلغ الجهة"],
      recent_trends: ["تزايد استخدام ذكاء اصطناعي لصياغة رسائل عربية أكثر إقناعاً", "انتشار صفحات مزيفة تُبنى بسرعة وتُنقل بين نطاقات جديدة"],
    },
  },
  {
    match: /(فدية|رانسوم|ransom|تشفير ملفات)/i,
    data: {
      name: "برمجيات الفدية (Ransomware)",
      aliases: ["فايروس الفدية", "Ransomware"],
      summary: "برمجية خبيثة تشفّر ملفات الضحية وتطالب بفدية مقابل مفتاح فك التشفير. تنتشر عبر المرفقات والروابط والثغرات غير المحدثة، وأحدث أضراراً كبيرة للأعمال لاعتمادها على نسخ احتياطية غير موجودة أو غير مجرّبة.",
      spread: ["مرفقات بريد زائفة (فواتير، مستندات)", "ثغرات أنظمة غير محدثة", "برمجيات مقرصنة ومفاتيح تفعيل مزيفة", "إعلان مستخدم مخترق للشبكة الداخلية"],
      indicators: ["ملفات تفتح بامتداد غريب أو لا تفتح إطلاقاً", "رسالة فدية تظهر على الشاشة أو في المجلدات", "بطء شديد في الأقراص أثناء نشاط غير مفهوم"],
      targets: ["الأعمال والمكاتب الصغيرة", "المؤسسات التعليمية والطبية", "الأفراد ذوي ملفات قيّمة دون نسخ احتياطي"],
      mechanism: ["دخول عبر مرفق أو ثغرة", "تنفيذ صامت ورفع صلاحيات", "تشفير الملفات المحلية والمشتركة", "مطالبة بفدية مقابل المفتاح"],
      detection: ["مراقبة الظهور المفاجئ لملفات بامتدادات جديدة", "أدوات مكافحة فيروسات محدثة بسلوك الحماية الاستباقي", "مراجعة سجلات النشاط غير المعتاد على الملفات"],
      protection: ["نسخ احتياطية منتظمة بقاعدة 3-2-1 ومنفصلة عن الشبكة", "تحديث فوري لأنظمة التشغيل والبرمجيات", "تجنب المرفقات غير المتوقعة وتفعيل إظهار الامتدادات", "عند الإصابة: افصل الجهاز ولا تدفع — الدفع لا يضمن الاستعادة"],
      recent_trends: ["تحول الضغط إلى نشر البيانات المسربة إذا لم تُدفع الفدية", "استهداف النسخ الاحتياطية المتاحة على الشبكة أولاً"],
    },
  },
  {
    match: /(ddos|إغراق|انصياق|حجب الخدمة)/i,
    data: {
      name: "هجمات إغراق الخدمة (DDoS)",
      aliases: ["حجب الخدمة الموزع", "Denial of Service"],
      summary: "محاولة إسقاط خدمة أو موقع عبر إغراقها بطلبات هائلة من آلاف الأجهزة المخترقة معاً، فيتعذر على المستخدمين الحقيقيين الوصول. لا تسرق بيانات مباشرة لكنها تعطّل العمل وتُستخدم أحياناً للغطاء على اختراق أو للمطالبة بمال.",
      spread: ["شبكات بوتات جاهزة للإيجار", "استغلال بروتوكولات شبكة للتكبير (Amplification)", "بوتات إنترنت الأشياء الضعيفة الحماية"],
      indicators: ["تباطؤ أو سقوط مفاجئ للخدمة مع ترافيك شاذ", "طلبات من دول أو شبكات لا تخدمها", "سجلات مليئة بطلبات متكررة متطابقة"],
      targets: ["الخدمات عبر الإنترنت والمتاجر", "المنصات الإخبارية والمؤسسات", "لاعبون ومزودو خدمة صغار"],
      mechanism: ["تجميع آلاف الأجهزة المخترقة", "توجيه فيض طلبات للهدف في نفس اللحظة", "استهلاك نطاق أو موارد الخادم", "تعذر الخدمة للمستخدمين الحقيقيين"],
      detection: ["مراقبة الترافيك والتنبيه على القفزات غير المعتادة", "أدوات تحليل السجلات لأنماط الطلبات"],
      protection: ["خدمة حماية DDoS أو CDN أمام الخدمة", "محددات معدل الطلبات وقواعد جدار الحماية", "خطة طوارئ: قوائم سماوية وسعة إضافية عند الحاجة"],
      recent_trends: ["نمو هجمات الإيجار مقابل مبالغ صغيرة", "استهداف خدمات صغيرة لغياب حماية"],
    },
  },
];

function localThreatIntel(name: string): ThreatIntelOutcome {
  const text = sanitizeText(name, 300);
  const hit = THREAT_KB.find((t) => t.match.test(text));
  if (hit) {
    return { mode: "local", ...hit.data, engine: "local", caveats: ["تقرير من قاعدة معرفة محلية عامة — ليس تحليلاً لحظياً لحالة جارية."], disclaimer: INTEL_DISCLAIMER };
  }
  return {
    mode: "local",
    engine: "local",
    name: text,
    aliases: [],
    summary: "لم نعرف مصطلحاً محدداً لهذا التهديد في قاعدة المعرفة المحلية. القاعدة العامة في الأمن السيبراني: أي تهديد يمر عبر أحد المسارات الرئيسية — رسالة خادعة، ملف أو رابط خبيث، ثغرة غير محدثة، أو وصول غير مصرح عبر بيانات دخول مسربة. حصن هذه المسارات الأربعة وستكون محصناً أمام الغالبية العظمى من التهديدات المسمّاة وغير المسمّاة.",
    spread: ["رسائل وروابط خادعة", "مرفقات وملفات مصابة", "ثغرات أنظمة غير محدثة", "بيانات دخول مسربة أو مخترقة"],
    indicators: ["سلوك غير مألوف في الجهاز أو الحساب", "رسائل تخرج من حسابك دون علمك", "تنبيهات دخول من أماكن لا تعرفها"],
    targets: ["الأفراد عبر حساباتهم الشخصية", "المؤسسات عبر موظفيها وأنظمتها"],
    mechanism: ["وصول أولي عبر مسار من المسارات أعلاه", "تثبيت وتوسع داخل البيئة", "تنفيذ الهدف: سرقة، تشفير، تجسس أو إتلاف", "إخفاء الآثار لاستمرار الوصول"],
    detection: ["فحص الروابط والأرقام في هذه المنصة", "فحص دوري بأداة حماية موثوقة ومحدثة", "مراجعة أنشطة الحسابات وتنبيهات الدخول"],
    protection: ["تحقق بخطوتين لكل الحسابات المهمة", "تحديثات أمنية فورية", "نسخ احتياطية مجرّبة", "لا تفتح مرفقات أو روابط غير متوقعة مهما بدت مقنعة"],
    recent_trends: ["التهديدات تزداد تخصيصاً بلغة الضحية وسياقها"],
    caveats: ["لم نتعرف على الاسم المحدد في قاعدة المعرفة المحلية — جرّب تسمية نوع التهديد (تصيد، فدية، تجسس…) أو اسأل المساعد الذكي مباشرة."],
    disclaimer: INTEL_DISCLAIMER,
  };
}

export async function runThreatIntel(
  threatName: string,
  pref: EnginePref = "auto",
  /** v3.4.6 — افتراضي false: بلا موافقة صريحة لا يغادر اسم التهديد الخادم */
  externalAllowed = false,
): Promise<ThreatIntelOutcome> {
  if (!externalAllowed) {
    recordAiReject("intel", "consent-local");
    recordAiCall("intel", { mode: "local" });
    return { ...localThreatIntel(threatName), note: "الوضع المحلي: تقرير من قاعدة معرفة درعك الداخلية — لم يُرسل أي طلب خارجي. فعّل المعالجة الخارجية لإثراء اختياري." };
  }
  const payload = `اسم التهديد المطلوب تقريره: ${sanitizeText(threatName, 300)}`;
  const res = await chatJsonE<Record<string, unknown>>(THREAT_INTEL_SYSTEM, payload, 30_000, pref);
  if (!res) {
    recordAiReject("intel", "external-failed");
    recordAiCall("intel", { mode: "local" });
    return { ...localThreatIntel(threatName), ...(pref === "openai" ? { note: openaiUnavailableNote() } : {}) };
  }
  recordAiCall("intel", { mode: "ai" });

  const pickStrArr = (v: unknown, max: number, len: number) =>
    Array.isArray(v) ? (v as unknown[]).filter((i): i is string => typeof i === "string").slice(0, max).map((i) => sanitizeText(i, len)) : [];

  const summary = sanitizeText(String(res.data.summary ?? ""), 1200);
  if (!summary) return { ...localThreatIntel(threatName), ...(pref === "openai" ? { note: openaiFailedNote() } : {}) };

  return {
    mode: "ai",
    engine: res.engine,
    name: sanitizeText(String(res.data.name ?? ""), 120) || sanitizeText(threatName, 120),
    aliases: pickStrArr(res.data.aliases, 5, 80),
    summary,
    spread: pickStrArr(res.data.spread, 5, 200),
    indicators: pickStrArr(res.data.indicators, 6, 220),
    targets: pickStrArr(res.data.targets, 4, 180),
    mechanism: pickStrArr(res.data.mechanism, 6, 240),
    detection: pickStrArr(res.data.detection, 5, 220),
    protection: pickStrArr(res.data.protection, 6, 240),
    recent_trends: pickStrArr(res.data.recent_trends, 4, 220),
    caveats: pickStrArr(res.data.caveats, 3, 240).length ? pickStrArr(res.data.caveats, 3, 240) : ["تقرير تعريفي عام — ليس استخبارات لحظية لحملة جارية."],
    disclaimer: INTEL_DISCLAIMER,
  };
}

/* ═══════════════ أدوات مساعدة ═══════════════ */

export const DISCLAIMER =
  "هذا التحليل يعرض مؤشرات واحتمالات للتنبيه والمساعدة — لا يؤكد وقوع جريمة ولا يغني عن تقدير فريق بشري.";
export const RISK_DISCLAIMER =
  "التصنيف آلي مبدئي يساعد على ترتيب الأولويات فقط — القرار النهائي لتقدير فريق المراجعة البشري.";
export const GUIDE_DISCLAIMER =
  "هذه خطوات إرشادية عامة مخصصة لحالتك قدر المستطاع — لا تضمن نتيجة، وفي حالات الخطر البدني تواصل مع الجهات الأمنية المحلية.";

function normalizeLevel(v: unknown): RiskLevel {
  const s = String(v ?? "").toLowerCase();
  if (s === "urgent" || s === "critical") return "urgent";
  if (s === "high") return "high";
  if (s === "medium" || s === "moderate") return "medium";
  return "low";
}

function normalizeSeverity(v: unknown): BlackmailIndicator["severity"] {
  const s = String(v ?? "").toLowerCase();
  if (s === "critical") return "critical";
  if (s === "high") return "high";
  if (s === "medium" || s === "moderate") return "medium";
  return "low";
}

function dedupe(arr: string[]): string[] {
  return [...new Set(arr.filter((a) => a.trim().length > 0))].slice(0, 10);
}

/** مطابقة فئة النموذج مع الفئات القياسية للمنصة — تخطيط مرن ثم سقوط آمن للمحلي */
function normalizeDraftCategory(aiCategory: string, local: LocalBlackmailResult): string {
  const raw = sanitizeText(aiCategory, 60);
  if (raw) {
    const exact = BLACKMAIL_CATEGORIES.find((c) => c === raw);
    if (exact) return exact;
    const fuzzy = BLACKMAIL_CATEGORIES.find(
      (c) => raw.includes(c.slice(0, 8)) || c.includes(raw.slice(0, 8)),
    );
    if (fuzzy) return fuzzy;
  }
  return localDraftCategory(local);
}

function localDraftCategory(local: LocalBlackmailResult): string {
  if (local.matched.some((m) => m.id === "harm")) return "تهديدات مباشرة";
  if (local.matched.some((m) => m.id === "publication")) return "تهديد بنشر صور أو فيديو حميم";
  if (local.matched.some((m) => m.id === "financial")) return "ابتزاز مالي";
  if (local.matched.some((m) => m.id === "account")) return "اختراق حساب أو سرقة بيانات";
  if (local.matched.some((m) => m.id === "impersonation")) return "انتحال شخصية أو ملفات مزيفة";
  return "حالة أخرى";
}

function localDraftDescription(local: LocalBlackmailResult, text: string): string {
  const parts: string[] = [];
  parts.push(`تلقيت رسائل تحتوي مؤشرات: ${local.matched.map((m) => m.label).join("، ") || "غير محددة"}.`);
  if (local.demands.length) parts.push(`أبرز المطالب الظاهرة: ${local.demands.slice(0, 3).join(" / ")}.`);
  if (local.accounts.length) parts.push(`حسابات المشتبه به الظاهرة: ${local.accounts.slice(0, 3).join("، ")}.`);
  if (local.amounts.length) parts.push(`مبالغ مطلوبة ظاهرة: ${local.amounts.join("، ")}.`);
  parts.push("المحتوى الأصلي محفوظ لدي ولن أرسله إلا عند الطلب — هذه مسودة أولية من تحليل آلي وقد تحتاج تعديلاً.");
  return parts.join(" ").slice(0, 1200);
}

function buildLocalUrgentActions(level: RiskLevel): string[] {
  const base = ["لا تدفع ولا ترسل أي محتوى إضافي للمُبتزّ مهما حدث.", "احفظ الرسائل واللقطات كما هي دون حذف أو تعديل.", "أوقف الرد واحظر حساب المشتبه به دون حذف المحادثة."];
  if (level === "urgent" || level === "high") {
    base.push("قدّم بلاغاً مجهولاً عبر مركز مكافحة الابتزاز في هذه المنصة.");
  }
  if (level === "urgent") {
    base.push("إن وُجد تهديد بالأذى البدني أو التطفل على أهلك تواصل مع الجهات الأمنية في منطقتك وأخبر شخصاً موثوقاً.");
  }
  return base;
}

/** مسودة بلاغ محلية — بنية مسودة النموذج نفسها من استخراج المعجم المحلي حصراً */
function buildLocalDraft(text: string, local: LocalBlackmailResult): { category: string; description: string; suspectHint: string } {
  return {
    category: normalizeDraftCategory(local.matched[0]?.label ?? "", local),
    description: localDraftDescription(local, text),
    suspectHint: [...local.accounts, ...local.links].slice(0, 2).join(" / ") || "",
  };
}

function DEFAULT_RESOURCES(playbook: GuidePlaybook): string[] {
  return [
    "بلاغ مجهول — قسم «مكافحة الابتزاز» في هذه المنصة: بلا اسم ولا رقم هاتف.",
    "خزانة الأدلة — حفظ لقطاتك بمفتاح خاص بجهازك لا يُغادر.",
    "تتبع البلاغ — متابعة حالتك بالرقم المرجعي ورمز التتبع.",
    playbook.id === "sextortion" || playbook.id === "threats" ? "محلل الابتزاز — CYBER AI: استخراج مؤشرات ومعلومات للبلاغ من رسائل المُبتزّ." : "المساعد الذكي — CYBER AI: سؤال وجواب لحظي لأي حالة أمنية.",
  ];
}
