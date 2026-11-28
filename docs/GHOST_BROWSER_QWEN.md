# GHOST AI: Qwen browser education (experimental)

- Qwen2.5-1.5B-Instruct-q4f32_1-MLC, via pinned @mlc-ai/web-llm 0.2.89.
- Optional first download after the explicit button click; WebGPU, HTTPS, a compatible browser and GPU memory required. Actual compatibility and download size vary.
- The server's existing local safety triage always runs first. Only a fixed educational prompt plus a curated educational answer may reach the bundled Web Worker. No raw user conversation or incident text enters the model. The model's optional output is separate from the authoritative safety answer and excluded from future history.
- No Gemini/public API calls in browser mode, no database/schema changes, no paid API. Model download can contact upstream artifact hosts and consumes user bandwidth; weights may be cached on the device. Stopping terminates the worker, not cached weights.
- Fallback: unsupported device, failed load, failed inference or rejected answer leaves local response usable. The output filter is not a guarantee of accuracy or safety.
- Manual smoke test after deploy: enable from CYBER AI > المساعد الذكي; wait for ready; ask "ما هو التحقق بخطوتين؟" and "هات مثال"; verify Qwen label only for actual generated explanation; send a new incident "تم اختراق حسابي" and verify no Qwen output; try without WebGPU or block downloads and confirm local fallback. Test on target mobile/desktop devices before broad adoption. CI does not provide a real GPU.
