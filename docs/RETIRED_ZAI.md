# Retiring the legacy Z.ai integration

- The SDK is removed from the npm manifest and lock; its direct diagnostic scripts are retired.
- Historical API engine preferences remain accepted for compatibility. The retired preference and the default local preference cannot call any paid text provider. Existing explicit OpenAI requests still require the route's consent gate; no automatic OpenAI probe is run.
- The retired browser education layer and the former owner-only provider pilot have been removed. The new assistant has a separate hosted-model path with fresh conversation-processing consent. See ASSISTANT-SETUP.md.
- The blackmail analyzer now accepts text and text files. Image-only requests and uploads with images receive an explicit unavailable message; do not confuse analysis with the separate report evidence attachments.
- No production environment variables, database, or deployment are changed by this patch. Test in CI before merging.
