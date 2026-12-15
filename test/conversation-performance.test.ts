import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { ConversationView } from "../extension/conversation.ts";
import type { ChatLine } from "../extension/types.ts";

initTheme("dark");

test("stable conversation wraps only once, including when snapshots replace the objects", () => {
  let wraps = 0;
  const theme = { fg: (_: string, text: string) => { wraps++; return text; } } as Theme;
  const view = new ConversationView({ requestRender() {}, terminal: { rows: 32 } } as any, theme, () => {});
  const items: ChatLine[] = Array.from({ length: 1500 }, (_, i) => ({ kind: "tool", text: "running task " + i }));
  const draw = (width = 44, height = 8) => view.render(theme, width, height, items, ["Empty"], false).join("\n");
  assert.match(draw(), /running task 1499/);
  assert.equal(wraps, 1500);
  for (let i = 0; i < items.length; i++) items[i] = { ...items[i]! };
  assert.match(draw(44, 9), /running task 1499/);
  assert.equal(wraps, 1500);
  items.at(-1)!.text = "updated tail";
  assert.match(draw(), /updated tail/);
  assert.equal(wraps, 1501);
  items.push({ kind: "user", text: "new message" });
  assert.match(draw(), /new message/);
  assert.equal(wraps, 1502);
  view.scroll(-2000);
  assert.match(draw(), /running task 0/);
  items[0]!.text = "updated first";
  assert.match(draw(), /updated first/);
  assert.doesNotMatch(draw(), /running task 0\b/);
  const wideWraps = wraps;
  assert.match(draw(16), /updated first/);
  assert.equal(wraps, wideWraps + items.length);
  view.invalidate();
  draw(16);
  assert.equal(wraps, wideWraps + items.length * 2);
  items.length = 0;
  assert.match(draw(), /Empty/);
  assert.doesNotMatch(draw(), /updated/);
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
