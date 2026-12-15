// Synthetic history, but uses the production conversation renderer in a real Pi TUI.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ConversationView } from "../../extension/conversation.ts";
import type { ChatLine } from "../../extension/types.ts";

export default function latencyFixture(pi: ExtensionAPI) {
  pi.registerCommand("qa-viewport", {
    description: "Install a synthetic conversation for local TUI latency measurement",
    handler: async (args, ctx) => {
      const [size, run] = args.trim().split(/\s+/);
      const count = Number(size);
      if (!Number.isSafeInteger(count) || count < 0 || count > 10000) throw new Error("Invalid history size");
      if (count === 0) ctx.ui.setWidget("qa-history", undefined);
      else {
        const history: ChatLine[] = Array.from({ length: count }, (_, i) => ({
          kind: i % 5 === 0 ? "assistant" : i % 5 === 1 ? "user" : "tool",
          text: `Message ${i} with **formatted text** and 中文. ` + "x".repeat(40),
        }));
        ctx.ui.setWidget("qa-history", (tui, theme) => {
          const view = new ConversationView(tui, theme, () => {});
          return {
            render: width => view.render(theme, Math.min(width, 44), 8, history, [], false),
            invalidate: () => view.invalidate(),
          };
        }, { placement: "aboveEditor" });
      }
      ctx.ui.notify("QA viewport ready " + count + (run ? ":" + run : ""), "info");
    },
  });
}
