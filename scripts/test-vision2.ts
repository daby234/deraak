import ZAI from "z-ai-web-dev-sdk";
import sharp from "sharp";

async function main() {
  const zai = await ZAI.create();
  const buf = await sharp("scripts/test-image.png").png().toBuffer();
  const url = `data:image/png;base64,${buf.toString("base64")}`;
  for (const model of ["glm-4.5v", "glm-4v-flash", "glm-4v"]) {
    try {
      const t0 = Date.now();
      const v = await zai.chat.completions.createVision({
        model,
        messages: [{ role: "user", content: [
          { type: "text", text: "ما النص المكتوب في هذه الصورة؟ أجب بالكلمتين فقط." },
          { type: "image_url", image_url: { url } },
        ]}],
      });
      console.log(`${model} OK ${Date.now() - t0}ms →`, JSON.stringify(v?.choices?.[0]?.message?.content).slice(0, 150));
    } catch (e: any) {
      console.log(`${model} FAIL:`, String(e?.message ?? e).slice(0, 160));
    }
  }
}
main();
