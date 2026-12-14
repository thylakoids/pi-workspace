import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Agents } from "./agents.ts";
import registerSubagents from "./subagents/index.ts";
import registerPanels from "./ui.ts";

export default function workspace(pi: ExtensionAPI) {
  // Nested RPC workers may delegate, but never own a workspace or its UI.
  if (process.env.PI_SUBAGENT_RPC === "1") {
    registerSubagents(pi);
    return;
  }
  if (process.env.PI_SUBAGENT_ID && process.env.PI_SUBAGENT_SESSION) return;

  const agents = new Agents();
  agents.feed = registerSubagents(pi, name => agents.show?.(name));
  registerPanels(pi, agents);
}
