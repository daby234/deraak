/**
 * General public assistant: context-aware local triage and curated education.
 * Incident details never leave this route for enrichment. Optional external
 * educational requests are fixed, public developer-authored prompts only.
 * This is not a generative model, and must not be labeled as one.
 */
import { analyzeCyberCase } from "@/lib/ai/cyber-agent";
import { victimReply } from "@/lib/ai/victim-dialogue.mjs";

export type PublicMessage = { role: "user" | "assistant"; content: string };
export type PublicDialogue = { reply: string; educationalPrompt?: string; browserPrompt?: string };

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[\u0640\u064b-\u065f\u0670]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/\s+/g, " ").trim();
}

const education = [
  { match: /(?:التحقق بخطوتين|المصادقة|2fa|mfa|مفتاح مرور|passkey)/iu,
    prompt: "اشرح التحقق متعدد العوامل ومفاتيح المرور للحماية الرقمية، دون معلومات شخصية أو سيناريو حادث.",
    reply: "التحقق بخطوتين يضيف وسيلة تأكيد عند تسجيل الدخول. فعّله من إعدادات الأمان في التطبيق الرسمي. استخدم مفتاح مرور أو تطبيق مصادقة إذا كان متاحاً، واحتفظ برموز الاسترداد في مكان آمن. لا تشارك رمز التحقق مع أي شخص.",
    example: "مثال: عند دخولك من جهاز جديد، يطلب التطبيق تأكيداً من تطبيق المصادقة أو مفتاح المرور. حتى لو عرف شخص كلمة مرورك، لا تمنحه رمز التأكيد.",
    summary: "فعّل التحقق بخطوتين، واختر تطبيق مصادقة أو مفتاح مرور واحفظ رموز الاسترداد في مكان آمن." },
  { match: /(?:تصيد|phishing|رابط مزيف|رابط مشبوه|رسائل احتيال)/iu,
    prompt: "اشرح علامات التصيد الاحتيالي وأساليب الوقاية العامة باللغة العربية دون روابط أو بيانات شخصية.",
    reply: "التصيد محاولة لخداعك كي تكشف بيانات الدخول أو تحوّل أموالاً. من علاماته الإلحاح، وطلب رمز التحقق، ورابط يشبه اسم الجهة الرسمية. لا تستخدم رابط الرسالة؛ افتح التطبيق الرسمي بنفسك. التشابه وحده لا يثبت الاحتيال.",
    example: "مثال: تصلك رسالة تزعم أن حسابك سيُغلق وتطلب الدخول من رابط فيها. تجاهل الرابط وافتح التطبيق الرسمي للتحقق من التنبيه بنفسك.",
    summary: "لا تضغط روابط الرسائل المريبة ولا تشارك رموز التحقق؛ تحقق من الجهة عبر تطبيقها الرسمي." },
  { match: /(?:كلم[هة]\s+(?:ال)?مرور|كلمات مرور|كلم[هة] السر|باسورد|احمي حساب|حماي[هة] الحساب|password)/iu,
    prompt: "اشرح إنشاء كلمات مرور قوية وفريدة وحماية الحسابات الرقمية بطريقة عامة دون أي معلومات خاصة.",
    reply: "استخدم كلمة مرور طويلة وفريدة لكل حساب، ويفضل توليدها وحفظها بمدير كلمات مرور. فعّل التحقق بخطوتين، وأمّن بريد الاسترداد، وراجع الأجهزة المسجلة. لا ترسل كلمة مرورك هنا أو لأي شخص.",
    example: "مثال: أنشئ بمدير كلمات المرور كلمة طويلة وفريدة لكل من بريدك وحساباتك الأخرى. فعّل المصادقة الثنائية، وراجع أجهزة الدخول من إعدادات الأمان.",
    summary: "استخدم كلمة مرور فريدة لكل حساب، ومدير كلمات مرور، وتحققاً بخطوتين." },
  { match: /(?:نسخ احتياطي|backup|حفظ الملفات)/iu,
    prompt: "اشرح مبادئ النسخ الاحتياطي الآمن واستعادة الملفات باللغة العربية.",
    reply: "احتفظ بأكثر من نسخة من ملفاتك المهمة، على وسائط مختلفة، وبنسخة منفصلة عن الجهاز. شفّر النسخ الحساسة واختبر الاستعادة دورياً. النسخة المتصلة دائماً قد تتأثر بالبرمجيات الخبيثة.",
    example: "مثال: احتفظ بنسخة من صورك وملفاتك على جهازك، ونسخة على قرص خارجي منفصل، ونسخة في تخزين موثوق. جرّب استعادة ملف قبل الحاجة إليه.",
    summary: "احتفظ بنسخ مستقلة ومشفّرة، واختبر استعادتها بانتظام." },
  { match: /(?:برمجي[هة] خبيث[هة]|فيروس|malware|احمي جوالي|احمي جهازي|حماي[هة] الهاتف)/iu,
    prompt: "اشرح الوقاية العامة من البرمجيات الخبيثة وتأمين الهواتف دون تعليمات هجومية.",
    reply: "حدّث نظام الهاتف وتطبيقاته، وثبّت البرامج من مصادر رسمية، وراجع أذونات التطبيقات. لا تفتح ملفات مجهولة. إذا ظهرت مؤشرات سيطرة فعلية، افصل الجهاز المتأثر عن الشبكة واستخدم جهازاً آخر موثوقاً لتأمين حساباتك.",
    example: "مثال: إذا وصلتك رسالة تطلب تثبيت تطبيق مجهول، لا تثبته. افتح المتجر الرسمي، وحدّث التطبيقات، وراجع أذونات الوصول إلى الكاميرا والملفات.",
    summary: "حدّث جهازك، وثبّت التطبيقات من مصادر رسمية، وتجنب الملفات والأذونات المشبوهة." },
  { match: /(?:ابتزاز|blackmail|sextortion)/iu,
    prompt: "اشرح مفهوم الابتزاز الإلكتروني والوقاية العامة وخطوات طلب المساعدة، دون وصف ضحايا أو وقائع حقيقية.",
    reply: "الابتزاز الإلكتروني هو التهديد بغرض إجبار شخص على دفع مال أو تنفيذ طلب. عند وقوعه، لا تدفع ولا ترسل محتوى إضافياً. احتفظ بأدلة الرسائل، أوقف التواصل وأبلغ المنصة والجهات المختصة. إذا كان هناك خطر جسدي، اطلب مساعدة عاجلة من الجهات المحلية وشخص تثق به.",
    example: "مثال تعليمي: إذا هدد شخص بنشر محتوى خاص مقابل المال، فلا ترسل مالاً أو محتوى إضافياً. احتفظ بالأدلة واطلب الدعم وأبلغ المنصة والجهات المختصة.",
    summary: "لا تدفع ولا ترسل محتوى إضافياً؛ وثّق الأدلة وأبلغ واطلب مساعدة موثوقة." },
  { match: /(?:انتحال|impersonation)/iu,
    prompt: "اشرح مفهوم انتحال الهوية رقمياً وطرق الوقاية والإبلاغ العامة.",
    reply: "انتحال الهوية يعني استخدام اسم أو صورة شخص لخداع الآخرين. احمِ معلوماتك العامة، وراجع طلبات التواصل غير المألوفة. عند ظهور حساب منتحل، وثّق رابطه وأبلغ المنصة عبر خيار انتحال الهوية، دون مواجهة صاحبه.",
    example: "مثال: إذا ظهر حساب يستخدم اسمك وصورتك ويطلب المال من معارفك، وثّق الحساب وأبلغ المنصة، ونبّه معارفك عبر حسابك المعروف.",
    summary: "وثّق الحساب المنتحل وأبلغ المنصة، ولا تواجه صاحبه." },
  { match: /(?:اختراق|هكر|امن سيبراني|امن رقمي|cybersecurity|hacking)/iu,
    prompt: "اشرح مفهوم الأمن السيبراني والوقاية الأساسية من الاختراق، دون تعليمات هجومية أو بيانات شخصية.",
    reply: "الأمن السيبراني يعني حماية الحسابات والأجهزة والبيانات من الوصول غير المصرح به. ابدأ بالتحديثات، وكلمات المرور الفريدة، والتحقق بخطوتين، والنسخ الاحتياطي. مجرد الاشتباه أو بطء الجهاز لا يثبت وقوع اختراق.",
    example: "مثال: لتقليل خطر اختراق حساباتك، حدّث جهازك، وفعّل المصادقة الثنائية على بريدك، واستخدم كلمات مرور فريدة واحفظ نسخة احتياطية من ملفاتك.",
    summary: "احمِ الحسابات والأجهزة بالتحديثات والتحقق بخطوتين وكلمات مرور فريدة ونسخ احتياطية." },
] as const;

const EDUCATIONAL = /^(?:(?:ما|ايش|وش)\s+(?:هو|هي|معني|يعني)|ماذا يعني|ما المقصود|اشرح|عرفني|كيف\s+(?:احمي|اتجنب|احافظ|امنع|افعل|اسوي|انشئ|اختار|اعمل نسخ)|what is|how (?:can|do) i (?:protect|prevent|enable|avoid))/iu;
const EDUCATIONAL_FOLLOWUP = /^(?:اشرح اكثر|وضح اكثر|وضح لي اكثر|هات مثال|اعطني مثال|مثال|كيف اطبق ذلك|كيف اطبقها|كيف اطبقه|اختصر|اختصر لي|كيف يعني|زدني|مزيد من التفاصيل)[.!؟?]*$/iu;
const REPORT_HELP = /^(?:(?:كيف|وين|اين)\s+(?:ابلغ|اقدم\s+بلاغ|اعمل\s+بلاغ)|طريقة\s+(?:الابلاغ|تقديم بلاغ))/iu;
const PHYSICAL = /(?:يهددني\s+(?:بالقتل|بالضرب|باذي|بايذاء)|هددني\s+(?:بالقتل|بالضرب)|يهدد\s+حياتي|سوف يقتلني|سيقتلني|سيضربني|يلاحقني\s+في الواقع|(?:threatened|threatening)\s+to\s+(?:kill|hurt)\s+me)/iu;
const IDENTITY = /^(?:من انت|ايش انت|انت مين|ما اسمك|ايش اسمك|ماذا تستطيع|كيف تساعدني|ايش تقدر تسوي|who are you|what can you do)[.!؟?]*$/iu;
const NEW_TOPIC = /^(?:موضوع جديد|سؤال جديد|نغير الموضوع|ابدا من جديد)[.!؟?]*$/iu;
const IS_SOCIAL = /^(?:طيب|تمام|اوكي|اوك|حسنا|حاضر|ماشي|مفهوم|زين|حلو|شكرا|شكرا لك|تسلم|السلام عليكم|مرحبا|اهلا|هلا|ok|okay|thanks|thank you|hello|hi)[.!؟?،؛,\s]*$/iu;

// Exact, neutral conversational turns do not make an educational history unsafe.
// Incident and reporting checks still take priority; no raw user text is used in prompts.
function safeEducationTurn(t: string): boolean {
  return !PHYSICAL.test(t) && !REPORT_HELP.test(t)
    && (EDUCATIONAL.test(t) || EDUCATIONAL_FOLLOWUP.test(t) || IS_SOCIAL.test(t));
}

export async function publicDialogue(history: PublicMessage[]): Promise<PublicDialogue> {
  const last = history.at(-1);
  if (!last || last.role !== "user") return { reply: "اكتب سؤالك أولاً، دون إرسال أي بيانات سرية." };
  const t = normalize(last.content);
  const victim = victimReply(history);
  if (victim) return { reply: victim };
  if (PHYSICAL.test(t)) return { reply: "إذا كان التهديد بالأذى الجسدي حقيقياً أو وشيكاً، انتقل إلى مكان آمن واطلب مساعدة الجهات الأمنية المحلية وشخص تثق به فوراً. لا تواجه المُهدّد. احتفظ بأدلة الرسائل عندما يكون ذلك آمناً. هل أنت في مكان آمن الآن؟" };
  if (IDENTITY.test(t)) return { reply: "أنا مساعد درعك للأمن الرقمي. أساعدك في فهم التهديدات وتأمين الحسابات والأجهزة وتحديد خطوات الحماية. أعمل هنا بالقواعد المحلية ما لم يُستخدم نموذج خارجي فعلياً، ولا أستطيع التحقق من اختراق أو تنفيذ إجراء نيابة عنك." };
  if (NEW_TOPIC.test(t)) return { reply: "أكيد. اضغط «محادثة جديدة» لمسح السياق السابق، ثم اكتب سؤالك الجديد." };
  if (REPORT_HELP.test(t)) return { reply: "افتح قسم مكافحة الابتزاز في درعك، واختر تقديم بلاغ. اكتب وصفاً مختصراً لما حدث، واحتفظ برقم البلاغ ورمز تتبعه بعد الإرسال. لا تنشر الأدلة الخاصة في المحادثة العامة. هل تريد شرح خطوات الإبلاغ أم التعامل مع تهديد قائم؟" };

  const userMessages = history.filter(m => m.role === "user");
  const previous = history.slice(0, -1);
  const earlierIncident = previous.some(m => m.role === "user")
    ? await analyzeCyberCase(previous.map(m => ({ role: m.role === "assistant" ? "agent" : "user", content: m.content })), { consent: false, recordMetrics: false })
    : null;
  const active = !!earlierIncident && (earlierIncident.type !== "unknown" || earlierIncident.urgency !== "routine");
  const educational = EDUCATIONAL.test(t);
  // A genuine incident or a mixed sentence with new evidence takes priority.
  // Educational prompts are fixed, never assembled from user text.
  const current = await analyzeCyberCase([{ role: "user", content: last.content }], { consent: false, recordMetrics: false });
  const hasCurrentIncident = current.type !== "unknown" || current.urgency !== "routine";
  if (educational && !hasCurrentIncident) {
    const entry = education.find(item => item.match.test(t));
    if (entry) {
      const safeEducationHistory = !active && userMessages.slice(0, -1).every(m => safeEducationTurn(normalize(m.content)));
      return { reply: entry.reply,
        ...(!active && userMessages.length === 1 ? { educationalPrompt: entry.prompt } : {}),
        ...(safeEducationHistory ? { browserPrompt: entry.prompt } : {}) };
    }
  }
  // Only approved educational topics can continue into browser generation.
  // Never send arbitrary conversation text or a user's credentials to the model.
  if (!active && !hasCurrentIncident && EDUCATIONAL_FOLLOWUP.test(t)) {
    const older = userMessages.slice(0, -1).map(m => normalize(m.content));
    if (older.length && older.every(safeEducationTurn)) {
      const topic = older.slice().reverse().map(p => EDUCATIONAL.test(p) ? education.find(e => e.match.test(p)) : undefined).find(Boolean);
      if (topic) {
        const concise = /^اختصر/u.test(t);
        return {
          reply: concise ? topic.summary : topic.example,
          browserPrompt: topic.prompt + (concise ? " لخّص الإرشاد في جملة قصيرة دون تكرار." : " أضف مثالاً تعليمياً قصيراً أو شرحاً مبسطاً دون تكرار."),
        };
      }
    }
  }
  const outcome = await analyzeCyberCase(history.map(m => ({ role: m.role === "assistant" ? "agent" : "user", content: m.content })), { consent: false, recordMetrics: false });
  if (outcome.dialogueReply) return { reply: outcome.dialogueReply };
  if (outcome.type !== "unknown" || outcome.urgency !== "routine") {
    const actions = outcome.recommendedActions.slice(0, 2);
    const reply = [
      outcome.urgency === "urgent" ? "هذه حالة تستدعي التحرك سريعاً بناء على وصفك، وليست إثباتاً للاختراق." : "من وصفك توجد مؤشرات تستدعي الحذر، لكن لا يمكن الجزم بالحادث.",
      ...actions.map((a, i) => (i + 1) + ". " + a),
      outcome.nextQuestion,
    ].filter(Boolean).join("\n");
    const lastAssistant = [...previous].reverse().find(m => m.role === "assistant")?.content;
    if (lastAssistant === reply || (lastAssistant && actions.length > 0 && actions.every(a => lastAssistant.includes(a)) && !hasCurrentIncident)) {
      return { reply: outcome.nextQuestion
        ? "خلينا نكمل الخطوة التالية دون تكرار التعليمات. " + outcome.nextQuestion
        : "أخبرني ماذا حدث عند تنفيذ الخطوات السابقة، أو أي خطوة تريد شرحها. لا ترسل كلمات مرور أو رموز تحقق." };
    }
    return { reply };
  }
  if (IS_SOCIAL.test(t)) return { reply: "تمام، أنا هنا إذا احتجت مساعدة أمنية. ما الذي تريد حمايته أو الاستفسار عنه؟" };
  const entry = education.find(item => item.match.test(t));
  if (educational && entry) return { reply: entry.reply };
  return { reply: "أقدر أساعدك في الأمن الرقمي. هل سؤالك عن حماية حساب، جهاز، رابط أو رسالة مشبوهة، أم عن بلاغ ابتزاز؟ صف ما تحتاجه دون أسماء أو كلمات مرور أو رموز تحقق." };
}
