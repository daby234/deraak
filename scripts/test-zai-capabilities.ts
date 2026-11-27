/**
 * اختبار قدرات SDK: المحادثة النصية + الرؤية (Vision) + قياس زمن الاستجابة.
 * يُشغَّل مرة واحدة: bun scripts/test-zai-capabilities.ts
 */
import ZAI from "z-ai-web-dev-sdk";

async function main() {
  const started = Date.now();
  const zai = await ZAI.create();
  console.log("ZAI.create OK in", Date.now() - started, "ms");

  // 1) محادثة نصية
  try {
    const t0 = Date.now();
    const c = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: "أنت مساعد أمن سيبراني عربي. أجب بجملة واحدة فقط." },
        { role: "user", content: "ما هو التصيد الاحتيالي؟" },
      ],
      thinking: { type: "disabled" },
    });
    const txt = c?.choices?.[0]?.message?.content ?? "";
    console.log("TEXT OK in", Date.now() - t0, "ms →", JSON.stringify(txt.slice(0, 120)));
  } catch (e: any) {
    console.log("TEXT FAIL:", e?.message?.slice(0, 150));
  }

  // 2) رؤية بنماذج مختلفة — صورة PNG حمراء 1x1
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const redPng =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAF0lEQVR4nGP8z8Dwn4GKgImaho0ZGxgYABnQATkDzYJpAAAAAElFTkSuQmCC";
  for (const model of ["glm-4.5v", "glm-4v", "glm-4.1v-thinking-flash", "glm-4v-flash"]) {
    try {
      const t0 = Date.now();
      const v = await zai.chat.completions.createVision({
        model,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "صف محتوى الصورة بكلمتين فقط." },
              { type: "image_url", image_url: { url: redPng } },
            ],
          },
        ],
      });
      const out = v?.choices?.[0]?.message?.content ?? JSON.stringify(v).slice(0, 100);
      console.log(`VISION ${model} OK in ${Date.now() - t0}ms →`, JSON.stringify(out).slice(0, 120));
    } catch (e: any) {
      console.log(`VISION ${model} FAIL:`, String(e?.message ?? e).slice(0, 120));
    }
  }

  // 3) إخراج JSON منظّم (للمحللات)
  try {
    const t0 = Date.now();
    const j = await zai.chat.completions.create({
      messages: [
        {
          role: "assistant",
          content:
            'أنت محرك تحليل. أعد JSON فقط بهذا الشكل: {"score": رقم 0-100, "verdict": "safe"|"suspicious"|"dangerous", "reasons": ["..."]} بدون أي نص إضافي.',
        },
        { role: "user", content: "حلل هذه الرسالة: «حسابك سيتم إيقافه خلال 24 ساعة، اضغط الرابط لتأكيد بياناتك»" },
      ],
      thinking: { type: "disabled" },
    });
    console.log("JSON OK in", Date.now() - t0, "ms →", JSON.stringify(j?.choices?.[0]?.message?.content ?? "").slice(0, 250));
  } catch (e: any) {
    console.log("JSON FAIL:", e?.message?.slice(0, 150));
  }
}

main().catch((e) => {
  console.error("FATAL:", e?.message);
  process.exit(1);
});
