import { getMarkdownTheme, getSelectListTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { Editor, Markdown, stripTerminalSequences, wrapTextWithAnsi, type TUI } from "@earendil-works/pi-tui";
import type { ChatLine } from "./types.ts";

type Cursor = { message: number; row: number };
type Anchor = { ordinal: number; row: number };
type Block = { kind: ChatLine["kind"]; text: string; separator: boolean; lines: readonly string[] };
const before = (a: Cursor, b: Cursor) => a.message < b.message || (a.message === b.message && a.row < b.row);

// A resumed worker has a saved prefix followed by a rolling live suffix.
// Find the pinned line, or the first retained line after a gap. Side and
// temporary views are append-only and can use their array index directly.
function locate(ordinal: number, messages: ChatLine[]): number {
  if (ordinal < messages.length && (messages[ordinal]!.ordinal ?? ordinal) === ordinal) return ordinal;
  let lo = 0, hi = messages.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if ((messages[mid]!.ordinal ?? mid) < ordinal) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Move between wrapped rows without laying out the rest of the transcript. */
function move(start: Cursor, delta: number, count: number, block: (i: number) => readonly string[]): Cursor {
  let { message, row } = start;
  if (delta < 0) {
    let left = -delta;
    while (left > row) {
      if (message === 0) return { message: 0, row: 0 };
      left -= row;
      row = block(--message).length;
    }
    return { message, row: row - left };
  }
  while (message < count) {
    const rest = block(message).length - row;
    if (delta < rest) return { message, row: row + delta };
    delta -= rest;
    message++;
    row = 0;
  }
  return { message: count, row: 0 };
}

/** Per-thread composer and viewport. No transport, focus routing or launch policy here. */
export class ConversationView {
  readonly editor: Editor;
  // No anchor means follow the newest messages. A browsing anchor keeps its
  // message when new output arrives, even if the tail grows by many rows.
  private anchor?: Anchor;
  private moves: number[] = [];
  private below = false;
  page = 1;
  private markdown = new WeakMap<ChatLine, { source: string; block: Markdown }>();
  private layout?: { theme: Theme; width: number; length: number; blocks: Map<number, Block> };

  constructor(tui: TUI, theme: Theme, submit: (text: string) => void) {
    this.editor = new Editor(tui, {
      borderColor: line => theme.fg(this.editor.focused ? "accent" : "borderMuted", line),
      selectList: getSelectListTheme(),
    });
    this.editor.onSubmit = text => {
      if (!text) return;
      this.editor.addToHistory(text);
      this.followTail();
      submit(text);
    };
  }
  get hasDraft() { return Boolean(this.editor.getText()); }
  get hasMoreBelow() { return this.below; }
  followTail() {
    this.anchor = undefined;
    this.moves.length = 0;
    this.below = false;
  }
  invalidate() {
    this.editor.invalidate();
    this.releaseHistoryLayout();
  }
  releaseHistoryLayout() {
    this.markdown = new WeakMap();
    this.layout = undefined;
  }
  scroll(delta: number) {
    if (delta) this.moves.push(delta);
  }

  private message(line: ChatLine, theme: Theme, width: number): readonly string[] {
    if (line.kind === "assistant") {
      let cached = this.markdown.get(line);
      if (!cached) {
        cached = { source: "", block: new Markdown("", 0, 0, getMarkdownTheme()) };
        this.markdown.set(line, cached);
      }
      if (cached.source !== line.text) {
        cached.source = line.text;
        cached.block.setText(stripTerminalSequences(line.text));
      }
      return cached.block.render(width);
    }
    const color = line.kind === "user" ? "accent" : line.kind === "error" ? "error" : "muted";
    const text = (line.kind === "user" ? "› " : "") + stripTerminalSequences(line.text);
    return wrapTextWithAnsi(theme.fg(color, text), width);
  }

  render(theme: Theme, width: number, height: number, messages: ChatLine[], empty: string[], compose: boolean) {
    const editor = compose ? this.editor.render(width) : [];
    const room = Math.max(0, height - editor.length);
    this.page = Math.max(1, room - 1);
    if (!room) { this.below = false; return editor.slice(-height); }
    const count = messages.length;
    if (this.layout?.width !== width || this.layout.theme !== theme) {
      this.layout = { theme, width, length: count, blocks: new Map() };
    }
    const { blocks } = this.layout;
    // Discard entries from a removed suffix, but don't scan the cache on every frame.
    if (count < this.layout.length) for (const i of blocks.keys()) if (i >= count) blocks.delete(i);
    this.layout.length = count;
    if (!count) {
      // A reopened agent can briefly be Loading; keep its scroll anchor until history arrives.
      this.moves.length = 0;
      this.below = false;
      return [...empty.slice(0, room), ...Array(Math.max(0, room - empty.length)).fill(""), ...editor];
    }
    // Blank assistant placeholders produce no rows. Do not introduce a leading gap.
    const first = messages.findIndex(line => line.kind !== "assistant" ||
      /^\s*[^\s\x1b]/.test(line.text) || stripTerminalSequences(line.text).trim() !== "");
    const rows = (i: number): readonly string[] => {
      const message = messages[i]!;
      const separator = i > first && first !== -1 && message.kind !== "tool";
      const cached = blocks.get(i);
      if (cached?.kind === message.kind && cached.text === message.text && cached.separator === separator) return cached.lines;
      const rendered = this.message(message, theme, width);
      const lines = separator ? ["", ...rendered] : rendered;
      blocks.set(i, { kind: message.kind, text: message.text, separator, lines });
      return lines;
    };
    const tail = move({ message: count, row: 0 }, -room, count, rows);
    let start = tail;
    const index = this.anchor ? locate(this.anchor.ordinal, messages) : count;
    const evicted = this.anchor && index < count && (messages[index]!.ordinal ?? index) > this.anchor.ordinal;
    if (this.anchor && index < count) {
      // Rewrapping can remove rows. Keep the last surviving row of this message.
      const last = Math.max(0, rows(index).length - 1);
      start = move({ message: index, row: evicted ? 0 : Math.min(this.anchor.row, last) }, 0, count, rows);
    }
    if (before(tail, start)) start = tail;
    for (const delta of this.moves) {
      start = move(start, delta, count, rows);
      if (before(tail, start)) start = tail;
    }
    // Overscrolling can land on a zero-row placeholder before the first visible row.
    start = move(start, 0, count, rows);
    // Keep an evicted position until full history arrives or the user scrolls.
    if (!evicted || this.moves.length) {
      this.anchor = before(start, tail)
        ? { ordinal: messages[start.message]!.ordinal ?? start.message, row: start.row }
        : undefined;
    }
    this.moves.length = 0;
    // Only materialize the viewport (and rows newly reached by scrolling).
    let { message, row } = start;
    const lines: string[] = [];
    while (message < count && lines.length < room) {
      const part = rows(message);
      while (row < part.length && lines.length < room) lines.push(part[row++]!);
      if (row === part.length) { row = 0; message++; }
    }
    // The anchor is above the tail exactly when more rows exist below. Counting
    // them would wrap the entire offscreen suffix after a terminal resize.
    this.below = before(start, tail);
    if (!lines.length) lines.push(...empty.slice(0, room));
    while (lines.length < room) lines.push("");
    return [...lines, ...editor].slice(-height);
  }
}
