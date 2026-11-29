import type { ViewId } from "./nav-config";

export function openPrimaryAssistant(navigate: (view: ViewId) => void) {
  window.dispatchEvent(new CustomEvent("deraak:ai-tab", { detail: { tab: "assistant" } }));
  navigate("ai");
}
