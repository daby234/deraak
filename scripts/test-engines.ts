import { localRiskAssessment, runBlackmailAnalysis, localAssistantAnswer, runThreatDetection } from "../src/lib/ai/engines";

const r1 = localRiskAssessment("أرسل لي شخص يهدد بنشر صوري الخاصة إذا لم أرسل له مبلغ 50 ألف ريال، ويهدد بالتطفل على أهلي", "تهديد بنشر صور أو فيديو حميم");
console.log("RISK:", r1.level, r1.score, r1.factors.map(f => f.label).join(" | "));

const r2 = localRiskAssessment("حساب مزيف يحمل اسمي وينشر منشورات", "انتحال شخصية أو ملفات مزيفة");
console.log("RISK2:", r2.level, r2.score);

const bl = await runBlackmailAnalysis({ text: "عندي صورك وسيأنشرها لأهلك إلا إذا حوّلت 500 دولار اليوم خلال 24 ساعة، أرسل المبلغ عبر المحفظة @blackmail_bot t.me/threat http://x.com", files: [] });
console.log("BLACKMAIL:", bl.mode, bl.likelihood, bl.probability, "accounts:", bl.accounts, "amounts:", bl.amounts, "links:", bl.links, "demands:", bl.demands.length);
console.log("DRAFT cat:", bl.draftReport.category);
console.log("INDICATORS:", bl.indicators.map(i => `${i.severity}: ${i.text.slice(0,40)}`).join(" | "));

const bl2 = await runBlackmailAnalysis({ text: "مرحبا كيف حالك؟ جائزة الفوز بكابوس", files: [] });
console.log("BLACKMAIL-LOW:", bl2.likelihood, bl2.probability);

console.log("ASSIST:", localAssistantAnswer([{ role: "user", content: "أنا مبتز الآن ماذا أفعل؟" }]).slice(0, 80));

const d1 = await runThreatDetection("url", "http://192.168.1.5/login-verify-bank.html");
console.log("DETECT-URL:", d1.verdict, d1.score, d1.mode, d1.aiSummary?.slice(0, 80));
const d2 = await runThreatDetection("message", "حسابك سيتم إيقاف خلال 24 ساعة اضغط الرابط لتأكيد بياناتك بنك اليمن");
console.log("DETECT-MSG:", d2.verdict, d2.score, d2.mode, d2.aiTechnique);
