"use client";
import { useEffect, useRef, useState } from "react";
import type { WebWorkerMLCEngine } from "@mlc-ai/web-llm";
import { cleanQwenExplanation } from "@/lib/ai/browser-education";

const MODEL_ID = "Qwen2.5-1.5B-Instruct-q4f32_1-MLC";
type Status = "off" | "loading" | "ready" | "error";

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); });
  });
}

export function useBrowserQwen() {
  const [status, setStatus] = useState<Status>("off");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const worker = useRef<Worker | null>(null);
  const engine = useRef<WebWorkerMLCEngine | null>(null);
  const generation = useRef(0);
  const busy = useRef(false);
  const started = useRef(false);

  function release() {
    generation.current++;
    started.current = false;
    busy.current = false;
    engine.current = null;
    worker.current?.terminate();
    worker.current = null;
  }
  useEffect(() => () => release(), []);

  function stop() {
    release();
    setStatus("off");
    setProgress(0);
    setError("");
  }
  async function start() {
    if (started.current) return;
    started.current = true;
    const id = ++generation.current;
    setStatus("loading");
    setProgress(0);
    setError("");
    try {
      if (!window.isSecureContext || !navigator.gpu || typeof Worker === "undefined") throw new Error("unsupported");
      const adapter = await navigator.gpu.requestAdapter();
      if (id !== generation.current) return;
      if (!adapter) throw new Error("unsupported");
      const { CreateWebWorkerMLCEngine } = await import("@mlc-ai/web-llm");
      if (id !== generation.current) return;
      const w = new Worker(new URL("./qwen.worker.ts", import.meta.url), { type: "module" });
      worker.current = w;
      const failed = new Promise<never>((_, reject) => {
        w.addEventListener("error", () => reject(new Error("worker failed")), { once: true });
      });
      const loaded = await withDeadline(Promise.race([
        CreateWebWorkerMLCEngine(w, MODEL_ID, {
          logLevel: "ERROR",
          initProgressCallback: report => {
            if (id === generation.current && Number.isFinite(report.progress)) setProgress(Math.min(1, Math.max(0, report.progress)));
          },
        }, { context_window_size: 2048 }),
        failed,
      ]), 15 * 60_000);
      if (id !== generation.current) return;
      engine.current = loaded;
      setProgress(1);
      setStatus("ready");
    } catch (e) {
      if (id !== generation.current) return;
      const unsupported = e instanceof Error && e.message === "unsupported";
      release();
      setError(unsupported ? "هذا المتصفح أو الجهاز لا يدعم WebGPU." : "تعذر تحميل النموذج؛ تحقق من الاتصال والذاكرة ثم أعد المحاولة.");
      setStatus("error");
    }
  }

  async function explain(prompt: string, trustedAnswer: string): Promise<string | null> {
    const current = engine.current;
    if (!current || busy.current || !prompt || prompt.length > 450) return null;
    const id = generation.current;
    busy.current = true;
    try {
      // Only the server's approved fixed educational prompt and fixed
      // curated answer enter the browser model; user text never does.
      const response = await withDeadline(current.chat.completions.create({
        messages: [
          { role: "system", content: "أنت معلم للأمان الرقمي. قدّم شرحاً تعليمياً عربياً قصيراً وواضحاً في فقرة واحدة مع مثال افتراضي آمن. لا تخترع وقائع، لا تقدم تعليمات هجومية أو روابط، لا تطلب بيانات أو رموزاً سرية، لا تتعارض مع إرشادات السلامة المعطاة. إن لم تعرف قل ذلك." },
          { role: "user", content: prompt + "\nإرشاد مرجعي: " + trustedAnswer.slice(0, 900) },
        ],
        max_tokens: 180,
        temperature: 0.3,
        stream: false,
      }), 45_000);
      if (id !== generation.current) return null;
      return cleanQwenExplanation(response.choices[0]?.message.content);
    } catch {
      if (id === generation.current) {
        release();
        setError("تعذر توليد الشرح على جهازك. أعد تشغيل النموذج إذا رغبت.");
        setStatus("error");
      }
      return null;
    } finally {
      if (id === generation.current) busy.current = false;
    }
  }

  return { status, progress, error, enabled: status === "loading" || status === "ready", ready: status === "ready", start, stop, explain };
}
