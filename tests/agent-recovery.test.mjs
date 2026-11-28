// Focused integration tests for the actual TypeScript analyzer, with provider
// and metrics mocked. No database, network, real credentials or user data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/ai/cyber-agent.ts", import.meta.url), "utf8");
const { outputText, diagnostics } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  reportDiagnostics: true,
});
assert.equal(diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
let providerCalls = 0;
let providerReply = null;
const module = { exports: {} };
const stubs = {
  "@/lib/ai/zai": {
    chatJsonE: async () => { providerCalls++; return providerReply; },
    sanitizeText: (v, len) => String(v).slice(0, len),
  },
  "@/lib/ai/metrics": { recordAiCall() {}, recordAiReject() {} },
  "@/lib/checks/redact": { maskedPhoneOf: () => "••••••" },
};
new Function("require", "module", "exports", outputText)(
  (id) => {
    assert.ok(Object.hasOwn(stubs, id), "Unexpected import " + id);
    return stubs[id];
  }, module, module.exports,
);
const { analyzeCyberCase } = module.exports;
const first = "وصلتني رسالة تطلب رمز التحقق وتهدد بإغلاق حسابي. حلل التهديد وحدد درجة خطورته واشرح لي كيف أحمي حسابي.";
const user = content => ({ role: "user", content });
const agent = content => ({ role: "agent", content });
const start = async () => {
  const initial = await analyzeCyberCase([user(first)]);
  return { initial, history: [user(first), agent(initial.nextQuestion)] };
};
test("first turn remains elevated with prevention and explicit disclosure question", async () => {
  const { initial } = await start();
  assert.equal(initial.type, "phishing");
  assert.equal(initial.urgency, "elevated");
  assert.match(initial.recommendedActions[0], /لا تشارك/);
  assert.match(initial.nextQuestion, /لا تكتب الرمز/);
  assert.equal(initial.mode, "local");
  assert.equal(initial.privacyLocal, true);
  assert.equal(providerCalls, 0);
});
test("exact screenshot follow-up: urgent recovery steps first, platform question", async () => {
  const { history } = await start();
  const out = await analyzeCyberCase([...history, user("نعم، أعطيته رمز التحقق، وبعدها خرج حسابي من جهازي.")]);
  assert.equal(out.type, "phishing");
  assert.equal(out.urgency, "urgent");
  assert.match(out.recommendedActions[0], /استرداد حسابك/);
  assert.match(out.recommendedActions[1], /أمّن البريد/);
  assert.match(out.nextQuestion, /ما اسم المنصة/);
  assert.match(out.observedFacts.join(" "), /فقدت الوصول/);
});
test("explicit sharing without loss prioritizes password and sessions", async () => {
  const { history } = await start();
  const out = await analyzeCyberCase([...history, user("أعطيته رمز التحقق")]);
  assert.equal(out.urgency, "urgent");
  assert.match(out.recommendedActions[0], /غيّر كلمة مرور/);
  assert.match(out.recommendedActions[1], /الجلسات/);
  assert.match(out.nextQuestion, /ما زلت تستطيع الدخول/);
});
test("short affirmative answer advances to securing; subsequent denial of access advances to recovery", async () => {
  const { history } = await start();
  const second = [...history, user("ايوه")];
  const out = await analyzeCyberCase(second);
  assert.equal(out.urgency, "urgent");
  assert.match(out.recommendedActions[0], /غيّر كلمة مرور/);
  const lost = await analyzeCyberCase([...second, agent(out.nextQuestion), user("لا")]);
  assert.match(lost.recommendedActions[0], /استرداد حسابك/);
  assert.equal(lost.urgency, "urgent");
});
test("short denial to disclosure does not escalate and does not repeat question", async () => {
  const { initial, history } = await start();
  const out = await analyzeCyberCase([...history, user("لا")]);
  assert.equal(out.urgency, "elevated");
  assert.match(out.recommendedActions[0], /لا تشارك/);
  assert.notEqual(out.nextQuestion, initial.nextQuestion);
});
test("explicit denial in dialect does not create disclosure", async () => {
  const { history } = await start();
  const out = await analyzeCyberCase([...history, user("ما أعطيته رمز التحقق")]);
  assert.equal(out.urgency, "elevated");
  assert.match(out.recommendedActions[0], /لا تشارك/);
});
test("Yemeni lost-access phrase activates recovery even without sharing", async () => {
  const { history } = await start();
  const out = await analyzeCyberCase([...history, user("ما عد اقدر ادخل حسابي")]);
  assert.equal(out.urgency, "urgent");
  assert.match(out.recommendedActions[0], /استرداد حسابك/);
});
test("regained access changes recovery to containment and session review", async () => {
  const { history } = await start();
  const second = [...history, user("أعطيته رمز التحقق وبعدها خرج حسابي من جهازي")];
  const lost = await analyzeCyberCase(second);
  const regained = await analyzeCyberCase([...second, agent(lost.nextQuestion), user("استعدت حسابي")]);
  assert.match(regained.recommendedActions[0], /غيّر كلمة مرور/);
  assert.match(regained.nextQuestion, /راجعت الجلسات/);
  assert.equal(regained.urgency, "urgent");
});
test("neutral login and unrelated affirmative answers do not trigger recovery", async () => {
  const out = await analyzeCyberCase([user("وصلني رمز التحقق لتسجيل دخولي الذي طلبته بنفسي"), agent("هل تحتاج مساعدة؟"), user("نعم")]);
  assert.equal(out.type, "unknown");
  assert.equal(out.urgency, "routine");
  assert.doesNotMatch(out.recommendedActions[0], /استرداد حسابك/);
});
test("external response cannot demote urgency, reorder recovery, or override recovery question", async () => {
  const { history } = await start();
  providerReply = { engine: "openai", data: { type: "phishing", confidence: "low", urgency: "routine", recommendedActions: ["انتظر"], nextQuestion: "هل يوجد رابط آخر؟" } };
  try {
    const out = await analyzeCyberCase([...history, user("نعم أعطيته رمز التحقق وبعدها خرج حسابي من جهازي")], { consent: true });
    assert.equal(out.mode, "ai");
    assert.equal(out.urgency, "urgent");
    assert.match(out.recommendedActions[0], /استرداد حسابك/);
    assert.match(out.nextQuestion, /ما اسم المنصة/);
    assert.equal(providerCalls, 1);
  } finally { providerReply = null; }
});

// Broad threat triage: report, target clarification, dialects and negative controls.
const triageCases = [
  [
    "exact vague screenshot",
    "تم اختراقي ماذا اعمل",
    "unknown",
    "elevated"
  ],
  [
    "vague dialect",
    "هكروني ايش اسوي",
    "unknown",
    "elevated"
  ],
  [
    "vague English",
    "I got hacked, what should I do?",
    "unknown",
    "elevated"
  ],
  [
    "account dialect",
    "حسابي انسرق ايش اعمل",
    "account-compromise",
    "urgent"
  ],
  [
    "account Arabic",
    "تم اختراق حسابي",
    "account-compromise",
    "urgent"
  ],
  [
    "phone dialect",
    "جوالي تهكر",
    "malware",
    "urgent"
  ],
  [
    "device Arabic",
    "تم اختراق هاتفي",
    "malware",
    "urgent"
  ],
  [
    "device English",
    "My phone was hacked",
    "malware",
    "urgent"
  ],
  [
    "blackmail dialect",
    "واحد يهددني بنشر صوري",
    "blackmail",
    "urgent"
  ],
  [
    "fraud dialect",
    "نصبوا علي وسرقوا فلوسي",
    "financial-fraud",
    "elevated"
  ],
  [
    "impersonation",
    "واحد فتح حساب باسمي",
    "impersonation",
    "routine"
  ],
  [
    "negative account",
    "لم يتم اختراق حسابي",
    "unknown",
    "routine"
  ],
  [
    "negative device",
    "جهازي مش مخترق",
    "unknown",
    "routine"
  ],
  [
    "educational",
    "كيف أحمي حسابي من الاختراق؟",
    "unknown",
    "routine"
  ],
  [
    "educational definition",
    "ما هو الاختراق؟",
    "unknown",
    "routine"
  ],
  [
    "ordinary photo",
    "أريد حفظ صور السفر",
    "unknown",
    "routine"
  ],
  [
    "previous phishing",
    "وصلتني رسالة تطلب رمز التحقق وتهدد بإغلاق حسابي",
    "phishing",
    "elevated"
  ],
  [
    "normal login",
    "وصلني رمز التحقق لتسجيل دخولي الذي طلبته بنفسي",
    "unknown",
    "routine"
  ]
];
for (const [name, input, type, urgency] of triageCases) {
  test("triage: " + name, async () => {
    const out = await analyzeCyberCase([user(input)]);
    assert.equal(out.type, type);
    assert.equal(out.urgency, urgency);
    assert.equal(out.mode, "local");
    assert.equal(out.privacyLocal, true);
  });
}
test("vague hacking report uses honest label, immediate advice and target clarification", async () => {
  const out = await analyzeCyberCase([user("تم اختراقي ماذا اعمل")]);
  assert.match(out.typeLabel, /اشتباه اختراق/);
  assert.match(out.recommendedActions[0], /جهازاً موثوقاً/);
  assert.match(out.recommendedActions[1], /افصله عن الإنترنت/);
  assert.match(out.nextQuestion, /حسابك أم جهازك/);
});
test("target clarification preserves the user's report and picks account recovery", async () => {
  const first = user("تم اختراقي ماذا اعمل");
  const initial = await analyzeCyberCase([first]);
  const out = await analyzeCyberCase([first, agent(initial.nextQuestion), user("حسابي")]);
  assert.equal(out.type, "account-compromise");
  assert.match(out.recommendedActions[0], /غيّر كلمة مرور/);
});
test("target clarification picks device-specific guidance", async () => {
  const first = user("تم اختراقي ماذا اعمل");
  const initial = await analyzeCyberCase([first]);
  const out = await analyzeCyberCase([first, agent(initial.nextQuestion), user("جهازي")]);
  assert.equal(out.type, "malware");
  assert.match(out.recommendedActions[0], /افصل الجهاز/);
});
