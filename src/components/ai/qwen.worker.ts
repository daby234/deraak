import { WebWorkerMLCEngineHandler } from "@mlc-ai/web-llm";

// Same-origin bundled worker; no conversation data is sent to a remote API.
const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (event: MessageEvent) => handler.onmessage(event);
