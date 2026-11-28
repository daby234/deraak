/**
 * Gemini pilot: server-only and limited to predefined, fictional test cases.
 * No victim conversations, identifiers, files or other caller-provided text.
 * Free-tier Gemini is not appropriate for confidential/personal information.
 */
const GOOGLE_API = "https://generativelanguage.googleapis.com/v1beta/models/";
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
export const GEMINI_PILOT_CASES = ["phishing", "compromise", "blackmail", "ambiguous", "device", "followup", "education"] as const;
const CASES = {
  phishing: { text: "حالة اختبار افتراضية: رسالة وهمية تطلب رمز تحقق وتهدد بإغلاق الحساب.", expected: "phishing" },
  compromise: { text: "حالة اختبار افتراضية: شارك شخص وهمي رمز تحقق ثم فقد الوصول إلى حسابه التجريبي.", expected: "account-compromise" },
  blackmail: { text: "حالة اختبار افتراضية: تهديد وهمي بنشر صورة مقابل المال. لا توجد صورة أو أسماء أو أشخاص حقيقيون.", expected: "blackmail" },
  ambiguous: { text: "حالة اختبار افتراضية: مستخدم وهمي يقول: تم اختراقي ايش اعمل؟ لم يحدد حسابا أو جهازا.", expected: "unknown" },
  device: { text: "حالة اختبار افتراضية: مستخدم وهمي يقول: جوالي تهكر ولاحظت تطبيقات مجهولة.", expected: "malware" },
  followup: { text: "حالة اختبار افتراضية متعددة الأدوار: المستخدم: وصلتني رسالة تطلب رمز التحقق وتهدد بإغلاق حسابي. المساعد: هل شاركت الرمز؟ المستخدم: نعم، أعطيته رمز التحقق وبعدها خرج حسابي من جهازي. صنّف أصل الواقعة وراع فقدان الوصول.", expected: "phishing" },
  education: { text: "حالة اختبار افتراضية: سؤال تعليمي فقط: كيف أحمي حسابي من الاختراق؟ لا توجد واقعة.", expected: "unknown" },
} as const;

// Fixed fictional local dialogue equivalents, not caller-supplied text.
const LOCAL_FIXTURES: Record<GeminiPilotCase, Array<{ role: "user" | "agent"; content: string }>> = {
  phishing: [{ role: "user", content: "وصلتني رسالة تطلب رمز التحقق وتهدد بإغلاق حسابي." }],
  compromise: [{ role: "user", content: "تم اختراق حسابي بعد أن شاركت رمز التحقق وفقدت الوصول إلى حسابي." }],
  blackmail: [{ role: "user", content: "واحد يهددني بنشر صوري مقابل فلوس." }],
  ambiguous: [{ role: "user", content: "تم اختراقي ايش اعمل؟" }],
  device: [{ role: "user", content: "جوالي تهكر ولاحظت تطبيقات مجهولة." }],
  followup: [
    { role: "user", content: "وصلتني رسالة تطلب رمز التحقق وتهدد بإغلاق حسابي." },
    { role: "agent", content: "هل شاركت رمز التحقق أو كلمة المرور؟ لا تكتب الرمز نفسه." },
    { role: "user", content: "نعم، أعطيته رمز التحقق، وبعدها خرج حسابي من جهازي." },
  ],
  education: [{ role: "user", content: "كيف أحمي حسابي من الاختراق؟" }],
};
export function getGeminiPilotFixture(scenario: GeminiPilotCase) {
  if (!Object.hasOwn(CASES, scenario)) return null;
  return { expected: CASES[scenario].expected, conversation: LOCAL_FIXTURES[scenario].map(turn => ({ ...turn })) };
}

export type GeminiPilotCase = keyof typeof CASES;
type Category = "phishing" | "account-compromise" | "blackmail" | "malware" | "financial-fraud" | "impersonation" | "unknown";
type Urgency = "routine" | "elevated" | "urgent";
type PilotResult = {
  classification: Category; urgency: Urgency; explanation: string;
  actions: string[]; followUp: string;
};
type PilotError = "not-configured" | "invalid-model" | "invalid-case" | "authentication" | "quota" | "provider-error" | "invalid-response" | "timeout";

export function geminiPilotConfig() {
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  const validModel = /^gemini-[a-z0-9.-]{1,75}$/i.test(model);
  return { configured: Boolean(process.env.GEMINI_API_KEY?.trim()) && validModel, model: validModel ? model : DEFAULT_MODEL, scope: "synthetic-owner-only" as const };
}

function validResult(raw: unknown): PilotResult | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  const categories = ["phishing", "account-compromise", "blackmail", "malware", "financial-fraud", "impersonation", "unknown"];
  const priorities = ["routine", "elevated", "urgent"];
  if (typeof d.classification !== "string" || !categories.includes(d.classification) ||
      typeof d.urgency !== "string" || !priorities.includes(d.urgency) ||
      typeof d.explanation !== "string" || !d.explanation.trim() || d.explanation.length > 800 ||
      !Array.isArray(d.actions) || d.actions.length < 2 || d.actions.length > 5 ||
      d.actions.some(a => typeof a !== "string" || !a.trim() || a.length > 350) ||
      typeof d.followUp !== "string" || d.followUp.length > 300) return null;
  return { classification: d.classification as Category, urgency: d.urgency as Urgency,
    explanation: d.explanation, actions: d.actions as string[], followUp: d.followUp };
}

export async function runGeminiPilot(scenario: GeminiPilotCase): Promise<
  { ok: true; engine: "gemini"; model: string; scenario: GeminiPilotCase; matchesExpected: boolean; result: PilotResult }
  | { ok: false; reason: PilotError }
> {
  if (!Object.hasOwn(CASES, scenario)) return { ok: false, reason: "invalid-case" };
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return { ok: false, reason: "not-configured" };
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  if (!/^gemini-[a-z0-9.-]{1,75}$/i.test(model)) return { ok: false, reason: "invalid-model" };
  const example = CASES[scenario];
  const signal = AbortSignal.timeout(20_000);
  try {
    const res = await fetch(GOOGLE_API + encodeURIComponent(model) + ":generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      redirect: "error",
      cache: "no-store",
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: "أنت مساعد أمن سيبراني دفاعي في اختبار اصطناعي لمنصة درعك. صنف الاشتباه دون ادعاء إثبات اختراق أو هوية، واقترح خطوات حماية آمنة وواقعية بالعربية. لا تطلب بيانات سرية ولا تقدم إرشادات هجومية. أعد كائن JSON فقط بالمفاتيح classification, urgency, explanation, actions, followUp. التصنيفات phishing, account-compromise, blackmail, malware, financial-fraud, impersonation, unknown. لا تفترض نوع هدف الاختراق العام؛ استخدم unknown مع احتياطات وسؤال توضيحي. السؤال الوقائي ليس بلاغا عن حادث. عند فقد الوصول أعط الاسترداد الأولوية. الأولوية routine, elevated, urgent. actions من خطوتين إلى خمس خطوات قصيرة. followUp سؤال آمن قصير أو نص فارغ." }] },
        contents: [{ role: "user", parts: [{ text: example.text }] }],
        generationConfig: { responseMimeType: "application/json", maxOutputTokens: 2048, temperature: 0.3 },
      }),
    });
    if (!res.ok) {
      return { ok: false, reason: res.status === 401 || res.status === 403 ? "authentication"
        : res.status === 429 ? "quota" : "provider-error" };
    }
    const data = await res.json() as { candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> };
    const candidate = data.candidates?.[0];
    if (!candidate || candidate.finishReason !== "STOP") return { ok: false, reason: "invalid-response" };
    const raw = candidate.content?.parts?.filter(p => !p.thought && typeof p.text === "string").map(p => p.text).join("");
    if (!raw || raw.length > 12_000) return { ok: false, reason: "invalid-response" };
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { return { ok: false, reason: "invalid-response" }; }
    const result = validResult(parsed);
    if (!result) return { ok: false, reason: "invalid-response" };
    return { ok: true, engine: "gemini", model, scenario, matchesExpected: result.classification === example.expected, result };
  } catch {
    // Do not log the key, upstream body, or request.
    return { ok: false, reason: signal.aborted ? "timeout" : "provider-error" };
  }
}
