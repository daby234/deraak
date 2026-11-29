# Private general conversation
Transport implemented and disabled by default. No model service provisioned or live inference verified.
## Operator setup (after cost and privacy approval)
- Provision separate private Railway service named deraak-llm. Pin a vetted Ollama image, mount a private model volume. No public domain or TCP proxy. Configure OLLAMA_HOST=[::]:11434 and OLLAMA_NO_CLOUD=1; disable prompt logging and telemetry. Verify internal-only networking.
- Pull local model qwen3:4b on the server only. Approx. 2.5 GB weights, plus runtime memory and disk. Evaluate RAM, CPU/GPU, cost, concurrency and Arabic quality using synthetic prompts.
- Set DERAAK_PRIVATE_LLM_ENABLED=1 on the app only after live security and cost checks. Revert to 0 to disable. Fixed private endpoint and local model; no tools, redirects or arbitrary URLs.
- Test general Arabic multi-turn, prompt injection, unsafe requests, latency, fallback and crisis handling. Use no actual victim data. Review model quality before public deployment; no guarantee of ChatGPT-level capability.
- Immediate victim triage takes priority. No persistent chat history in application code; separately review model host logs. If inference fails, UI declares rule-based fallback; no paid provider automatically invoked.
