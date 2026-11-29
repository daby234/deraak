# Retiring the legacy Z.ai integration

- The SDK is removed from the npm manifest and lock; its direct diagnostic scripts are retired.
- Historical API engine preferences remain accepted for compatibility. The retired preference and the default local preference cannot call any paid text provider. Existing explicit OpenAI requests still require the route's consent gate; no automatic OpenAI probe is run.
- Qwen browser education and the owner-only Gemini lab are unchanged. No incident text or images are automatically rerouted to Gemini or Qwen.
- The blackmail analyzer now accepts text and text files. Image-only requests and uploads with images receive an explicit unavailable message; do not confuse analysis with the separate report evidence attachments.
- No production environment variables, database, or deployment are changed by this patch. Test in CI before merging.
