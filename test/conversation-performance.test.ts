import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { ConversationView } from "../extension/conversation.ts";
import type { ChatLine } from "../extension/types.ts";

initTheme("dark");

test("cold opening, resize and mutations lay out only rows reached by the viewport", () => {
  let wraps = 0;
  const theme = { fg: (_: string, text: string) => { wraps++; return text; } } as Theme;
  const view = new ConversationView({ requestRender() {}, terminal: { rows: 32 } } as any, theme, () => {});
  const items: ChatLine[] = Array.from({ length: 3000 }, (_, i) => ({ kind: "tool", text: "task " + i }));
  const draw = (width = 44, height = 8) => view.render(theme, width, height, items, ["Empty"], false).join("\n");
  assert.match(draw(), /task 2999/);
  assert.equal(wraps, 8);
  for (let i = 0; i < items.length; i++) items[i] = { ...items[i]! };
  assert.match(draw(), /task 2999/);
  assert.equal(wraps, 8);
  items.at(-1)!.text = "updated tail";
  assert.match(draw(), /updated tail/);
  assert.equal(wraps, 9);
  view.scroll(-view.page);
  const page = draw();
  assert.equal(wraps, 16, "one page only wraps newly exposed history");
  assert.equal(view.hasMoreBelow, true);
  items.push({ kind: "tool", text: "new message" });
  assert.equal(draw(), page, "appending doesn't drag a browsing reader back to the tail");
  assert.equal(view.hasMoreBelow, true);
  const saved = items.splice(0);
  assert.match(draw(), /Empty/);
  view.releaseHistoryLayout(); // close/reopen while history is loaded asynchronously
  items.push(...saved);
  assert.equal(draw(), page);
  view.scroll(20000);
  assert.match(draw(), /new message/);
  assert.equal(view.hasMoreBelow, false);
  const beforeResize = wraps;
  assert.match(draw(20), /new message/);
  assert.equal(wraps, beforeResize + 8);
  view.scroll(-20000);
  assert.match(draw(20), /task 0\b/);
  assert.equal(view.hasMoreBelow, true);
  items[0]!.text = "updated first";
  assert.match(draw(20), /updated first/);
});

test("warm layout matches a cold viewport through stream edits, history truncation and rewrap", () => {
  const theme = { fg: (_: string, text: string) => text } as Theme;
  const create = () => new ConversationView({ requestRender() {}, terminal: { rows: 32 } } as any, theme, () => {});
  const warm = create();
  const history: ChatLine[] = [
    { kind: "user", text: "A long prompt with multiple words and 中文" },
    { kind: "tool", text: "run tool" },
    { kind: "assistant", text: "**Pending**" },
  ];
  const check = (width: number, height: number) => {
    const empty = ["empty"];
    assert.deepEqual(warm.render(theme, width, height, history, empty, true),
      create().render(theme, width, height, history, empty, true));
  };
  check(40, 9);
  history[2]!.text += "\n\n- done";
  check(40, 9);
  history[1]!.kind = "user";
  check(40, 10);
  history.splice(1);
  check(14, 9);
  warm.releaseHistoryLayout();
  check(14, 9);
});


test("mixed wrapped rows scroll in order and show when more content is below the viewport", () => {
  const theme = { fg: (_: string, text: string) => text } as Theme;
  const view = new ConversationView({ requestRender() {}, terminal: { rows: 32 } } as any, theme, () => {});
  const messages: ChatLine[] = [
    { kind: "assistant", text: "" }, { kind: "user", text: "alpha" },
    { kind: "tool", text: "beta\ngamma" }, { kind: "user", text: "delta" },
    { kind: "assistant", text: "" }, { kind: "tool", text: "omega" },
  ];
  const draw = () => view.render(theme, 40, 3, messages, [], false);
  assert.deepEqual(draw(), ["› delta", "", "omega"]);
  view.scroll(-2);
  assert.deepEqual(draw(), ["gamma", "", "› delta"]);
  assert.equal(view.hasMoreBelow, true);
  view.scroll(-20);
  assert.deepEqual(draw(), ["› alpha", "beta", "gamma"]);
  assert.equal(view.hasMoreBelow, true);
  view.scroll(1);
  view.scroll(1);
  assert.deepEqual(draw(), ["gamma", "", "› delta"]);
});

test("one-line transcript follows the reference viewport across scrolls, resizes and new output", () => {
  const theme = { fg: (_: string, text: string) => text } as Theme;
  const view = new ConversationView({ requestRender() {}, terminal: { rows: 32 } } as any, theme, () => {});
  const messages: ChatLine[] = Array.from({ length: 24 }, (_, i) => ({ kind: "tool", text: "row " + i }));
  let top = 0, limit = 0, following = true, height = 8, rng = 1453;
  const check = () => {
    limit = Math.max(0, messages.length - height);
    top = following ? limit : Math.min(limit, top);
    if (top === limit) following = true;
    const expected = messages.slice(top, top + height).map(m => m.text);
    while (expected.length < height) expected.push("");
    assert.deepEqual(view.render(theme, 40, height, messages, [], false), expected);
    assert.equal(view.hasMoreBelow, top < limit);
  };
  check();
  for (let i = 0; i < 200; i++) {
    rng = (rng * 48271) % 2147483647;
    if (rng % 5 === 0) messages.push({ kind: "tool", text: "new " + i });
    else if (rng % 5 === 1) height = 4 + (rng % 15);
    else {
      const delta = rng % 31 - 15;
      top = Math.max(0, Math.min(limit, top + delta));
      following = top === limit;
      view.scroll(delta);
    }
    check();
  }
});

test("resizing while scrolled far back does not reformat offscreen messages for the footer", () => {
  let wraps = 0;
  const theme = { fg: (_: string, text: string) => { wraps++; return text; } } as Theme;
  const view = new ConversationView({ requestRender() {}, terminal: { rows: 32 } } as any, theme, () => {});
  const items: ChatLine[] = Array.from({ length: 3000 }, (_, i) => ({ kind: "tool", text: "msg " + i }));
  const draw = (width: number) => view.render(theme, width, 8, items, [], false).join("\n");
  draw(36);
  view.scroll(-3000);
  assert.match(draw(36), /msg 0\b/);
  wraps = 0;
  assert.match(draw(48), /msg 0\b/);
  assert.ok(wraps <= 16, "resize should rewrap only visible history and the tail; got " + wraps);
});

test("widening a wrapped message keeps its last row in view instead of skipping to the next message", () => {
  const theme = { fg: (_: string, text: string) => text } as Theme;
  const view = new ConversationView({ requestRender() {}, terminal: { rows: 32 } } as any, theme, () => {});
  const items: ChatLine[] = [
    { kind: "tool", text: "abcdefgh12345678" },
    { kind: "tool", text: "next\nlast" },
  ];
  const draw = (width: number) => view.render(theme, width, 2, items, [], false);
  assert.deepEqual(draw(8), ["next", "last"]);
  view.scroll(-1);
  assert.deepEqual(draw(8), ["12345678", "next"]);
  assert.deepEqual(draw(16), ["abcdefgh12345678", "next"]);
  assert.equal(view.hasMoreBelow, true);
  items.push({ kind: "tool", text: "new" });
  assert.deepEqual(draw(16), ["abcdefgh12345678", "next"]);
});

test("scrolling past leading empty placeholders on an exact fit stays at the tail", () => {
  const theme = { fg: (_: string, text: string) => text } as Theme;
  const view = new ConversationView({ requestRender() {}, terminal: { rows: 32 } } as any, theme, () => {});
  const items: ChatLine[] = [
    { kind: "assistant", text: "" },
    { kind: "assistant", text: "  " },
    { kind: "tool", text: "one\ntwo" },
  ];
  const draw = () => view.render(theme, 40, 2, items, [], false);
  view.scroll(-view.page);
  assert.deepEqual(draw(), ["one", "two"]);
  assert.equal(view.hasMoreBelow, false);
  items.push({ kind: "tool", text: "three" });
  assert.deepEqual(draw(), ["two", "three"]);
});

test("a browsing anchor survives the rolling live agent history and the full history at completion", () => {
  let wraps = 0;
  const theme = { fg: (_: string, text: string) => { wraps++; return text; } } as Theme;
  const view = new ConversationView({ requestRender() {}, terminal: { rows: 32 } } as any, theme, () => {});
  const history: ChatLine[] = Array.from({ length: 504 }, (_, i) => ({ kind: "tool", text: "row " + i, ordinal: i }));
  const draw = (from: number, end: number) => {
    const items = history.slice(from, end).map(line => ({ ...line }));
    return view.render(theme, 40, 3, items, [], false);
  };
  view.scroll(-200);
  const page = draw(0, 500);
  assert.deepEqual(page, ["row 297", "row 298", "row 299"]);
  wraps = 0;
  assert.deepEqual(draw(4, 504), page);
  assert.deepEqual(draw(0, 504), page);
  assert.ok(wraps <= 12, "moving the history window should only wrap the viewport and tail");

  // Repeated tool labels are common. A matching first line alone is not the anchor.
  view.followTail();
  history[298]!.text = history[297]!.text;
  view.scroll(-200);
  const repeated = draw(0, 500);
  assert.deepEqual(draw(1, 501), repeated);

  // The same pair also exists at the old index after the shift.
  history[299]!.text = history[297]!.text;
  view.followTail();
  view.scroll(-200);
  const identical = draw(0, 500);
  assert.deepEqual(draw(1, 501), identical);
  assert.deepEqual(draw(0, 504), identical);
});

test("a gap after a saved prefix clamps to retained output and restores the original position on completion", () => {
  const theme = { fg: (_: string, text: string) => text } as Theme;
  const view = new ConversationView({ requestRender() {}, terminal: { rows: 32 } } as any, theme, () => {});
  const lines: ChatLine[] = Array.from({ length: 12 }, (_, ordinal) => ({ kind: "tool", text: "line " + ordinal, ordinal }));
  const draw = (from: number) => view.render(theme, 36, 2, [...lines.slice(0, 2), ...lines.slice(from)], [], false);
  view.scroll(-7);
  assert.deepEqual(draw(2), ["line 3", "line 4"]);
  assert.deepEqual(draw(6), ["line 6", "line 7"]);
  assert.deepEqual(draw(7), ["line 7", "line 8"]);
  view.releaseHistoryLayout();
  assert.deepEqual(draw(2), ["line 3", "line 4"]);
  draw(6);
  view.scroll(1);
  assert.deepEqual(draw(6), ["line 7", "line 8"]);
  assert.deepEqual(draw(2), ["line 7", "line 8"], "user navigation replaces the evicted anchor");
});
