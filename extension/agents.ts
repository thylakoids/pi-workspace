import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { cleanLabel, padEndVisible, spinnerGlyphAt } from "./format.ts";
import type { Row as AgentRow } from "./subagents/rpc.ts";
import type { AgentFeed } from "./subagents/index.ts";

export type { AgentRow, AgentFeed };

export function active(row: AgentRow) {
  return ["starting", "running", "waiting", "finishing"].includes(row.state);
}

const waiting = (row: AgentRow) => row.state === "waiting" || Boolean(row.question);
const icons = { starting: "◌", waiting: "?", finishing: "…", done: "✓", failed: "!", interrupted: "■" };

/** Main and Agents use the same clock, glyph and vocabulary for the same launch. */
export function agentStatus(row: AgentRow, now: number) {
  const seconds = Math.max(0, Math.floor((now - row.startedAt) / 1000));
  const elapsed = String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
  const state = waiting(row) ? "waiting" : row.state;
  const glyph = state === "running" ? spinnerGlyphAt(now) : icons[state];
  const color = state === "failed" ? "error" : state === "waiting" ? "warning" : active(row) ? "accent" : "muted";
  const detail = row.question ? "Waiting for you" : (state === "running" || state === "waiting") && row.detail
    ? cleanLabel(row.detail) : state;
  return { glyph, color, elapsed, detail, state } as const;
}

/** Only active launches belong above Main. Keep user prompts and tool arguments in the detail view. */
export function renderAgentStatus(theme: Theme, live: AgentRow[], width: number, height: number, now = Date.now()) {
  if (!live.length || width < 1) return { lines: [], shown: [] };
  const count = Math.min(6, Math.max(1, Math.floor(height / 4) - 2));
  const blocked = live.filter(waiting);
  const shown = live.length <= count ? live : [...blocked, ...live.filter(r => !waiting(r))].slice(0, count);
  const counts = [live.length > blocked.length && (live.length - blocked.length) + " running",
    blocked.length && blocked.length + " waiting"].filter(Boolean).join(" · ");
  const border = (s: string) => theme.fg("borderMuted", s);
  const title = "╭─ Subagents · " + counts;
  const hint = width >= visibleWidth(title) + 16 ? " /subagent " : "";
  const lines = [border(truncateToWidth(title + " " + "─".repeat(Math.max(0, width - visibleWidth(title + hint) - 2)) + hint + "╮", width, "…"))];
  for (const row of shown) {
    const { glyph, color, elapsed, detail } = agentStatus(row, now);
    const prefix = border("│ ") + theme.fg(color, glyph) + " " + theme.fg("dim", elapsed) + "  ";
    const room = Math.max(0, width - visibleWidth(prefix) - 2);
    const status = truncateToWidth(detail, Math.max(0, Math.min(room - 10, Math.floor(room / 2))), "…");
    const name = truncateToWidth(cleanLabel(row.name), Math.max(0, room - visibleWidth(status) - 1), "…");
    const line = prefix + padEndVisible(name, room - visibleWidth(status)) + theme.fg(waiting(row) ? color : "muted", status) + border(" │");
    lines.push(truncateToWidth(line, width, ""));
  }
  const extra = live.length > count ? "╰─ +" + (live.length - count) + " more " : "╰";
  lines.push(border(truncateToWidth(extra + "─".repeat(Math.max(0, width - extra.length - 1)) + "╯", width, "")));
  return { lines, shown };
}

/** One subscription, no disk polling. Read only the displayed conversation and coalesce stream bursts. */
export class Agents {
  feed?: AgentFeed;
  rows: AgentRow[] = [];
  pending = 0;
  private live: AgentRow[] = [];
  private removeWidget?: () => void;
  private unsubscribe?: () => void;
  private refresh?: ReturnType<typeof setTimeout>;
  show?: (name?: string) => void;
  get busy() { return this.pending > 0 || this.rows.some(active); }
  get pendingOnly() { return this.pending > 0 && !this.live.length; }

  updateWidget(ui: ExtensionContext["ui"]) {
    this.live = this.rows.filter(active);
    if (this.live.length && !this.removeWidget) {
      ui.setWidget("subagent-status", (tui, theme) => {
        const timer = setInterval(() => tui.requestRender(), 120);
        this.removeWidget = () => ui.setWidget("subagent-status", undefined);
        let shown: AgentRow[] = [];
        // A border opens the list (null). An absent or cancelled press opens nothing.
        let pressed: { id: string; question?: string } | null | undefined;
        return {
          render: width => {
            const frame = renderAgentStatus(theme, this.live, width, tui.terminal.rows);
            shown = frame.shown;
            return frame.lines;
          },
          handleMouse: event => {
            // Pi supplies widget-local coordinates and emits click only for a stationary press/release.
            const hit = shown[event.y - 1];
            if (event.type === "press") {
              pressed = event.button !== "left" ? undefined : hit ? { id: hit.id, question: hit.question?.id } : null;
              if (pressed !== undefined) return { handled: true };
            }
            if (event.type === "drag") pressed = undefined;
            if (event.type !== "click") return;
            const target = pressed;
            pressed = undefined;
            if (target === undefined || target?.id !== hit?.id || target?.question !== hit?.question?.id) return;
            const row = this.rows.find(r => r.id === target?.id);
            if (!target || (row && active(row) && row.question?.id === target.question)) this.show?.(row?.name);
            return { handled: true };
          },
          invalidate() { pressed = undefined; },
          dispose: () => { clearInterval(timer); pressed = undefined; this.removeWidget = undefined; },
        };
      }, { placement: "aboveEditor" });
    } else if (!this.live.length) this.removeWidget?.();
  }

  connect(changed: () => void, show: (name?: string) => void) {
    if (!this.feed) return;
    this.show = show;
    this.unsubscribe?.();
    this.unsubscribe = this.feed.subscribe(() => {
      // Protect busy workspaces immediately, coalesce updates within the same state.
      const previous = this.busy;
      this.read();
      if (previous !== this.busy) {
        clearTimeout(this.refresh);
        this.refresh = undefined;
        changed();
      } else if (!this.refresh) this.refresh = setTimeout(() => { this.refresh = undefined; changed(); }, 60);
    });
    this.read();
    changed();
  }

  private read() {
    const snapshot = this.feed!.snapshot();
    this.rows = snapshot.rows;
    this.pending = snapshot.pending;
  }
  dispose() {
    this.removeWidget?.();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (this.refresh) clearTimeout(this.refresh);
    this.refresh = undefined;
    this.rows = [];
    this.live = [];
    this.pending = 0;
    this.feed = undefined;
    this.show = undefined;
  }
}
