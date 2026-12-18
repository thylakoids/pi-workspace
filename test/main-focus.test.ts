import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Editor, TuiAltScreen, TuiMainScreen, type Terminal } from "@earendil-works/pi-tui";
import { WorkspaceLayout } from "../extension/sidebar.ts";

function mount(t: TestContext, fullscreen: boolean, deferOverlay = false) {
  let input!: (data: string) => void;
  const terminal = {
    columns: 160, rows: 24, start(onInput: typeof input) { input = onInput; },
    stop() {}, hideCursor() {}, showCursor() {}, moveBy() {}, write() {},
  } as unknown as Terminal;
  const tui = fullscreen ? new TuiAltScreen(terminal) : new TuiMainScreen(terminal);
  const layout = new WorkspaceLayout();
  const main = () => new Editor(tui, { borderColor: text => text, selectList: {} as any });
  const original = main();
  const view = { current: original, render() { return this.current.render(80); }, invalidate() {} };
  tui.addChild(view);
  if (tui instanceof TuiAltScreen) tui.setLayoutRoot(view);
  tui.setFocus(original);
  tui.start();
  t.after(() => { layout.dispose(); tui.stop(); });

  const pendingOverlays: Array<() => void> = [];
  const context = { ui: { custom(build: Function, options: any) {
    let finish!: () => void;
    const done = new Promise<void>(resolve => { finish = resolve; });
    let handle: ReturnType<typeof tui.showOverlay> | undefined;
    const component = build(tui, {}, {}, () => { handle?.hide(); finish(); });
    const install = () => {
      handle = tui.showOverlay(component, options.overlayOptions());
      options.onHandle(handle);
    };
    if (deferOverlay) pendingOverlays.push(install);
    else install();
    return done;
  } } } as unknown as ExtensionContext;
  const panelKeys: string[] = [];
  const closePane: Partial<Record<"left" | "right", () => void>> = {};
  const open = (edge: "left" | "right") => layout.open(context, edge, true, (_tui, _theme, close) => (closePane[edge] = close, {
    render: () => [edge], invalidate() {}, dispose() {}, pointer() {}, setFocused() {},
    handleInput(data) {
      panelKeys.push(data);
      if (data === "q") close();
      if (data === "\x1b[C") layout.chat();
    },
  }));
  const replace = () => {
    const editor = main();
    view.current = editor;
    tui.setFocus(editor);
    return editor;
  };
  return { tui, layout, original, closePane, pendingOverlays, input: (data: string) => input(data), open, replace, panelKeys };
}

for (const fullscreen of [true, false]) {
  test(`Sessions receives Backspace release (${fullscreen ? "fullscreen" : "regular"})`, async t => {
    const { open, input, panelKeys, closePane } = mount(t, fullscreen);
    const left = open("left");
    input("\x1b[127;1:1u");
    input("\x1b[127;1:3u");
    assert.deepEqual(panelKeys, ["\x1b[127;1:1u", "\x1b[127;1:3u"]);
    closePane.left!();
    await left;
  });

  test(`Main gets its current composer back from either pane (${fullscreen ? "fullscreen" : "regular"})`, async t => {
    const { tui, layout, original, input, open, replace, panelKeys } = mount(t, fullscreen);
    const left = open("left");
    input("\x1b[C");
    assert.equal(tui.getFocusedComponent(), original);
    const current = replace();
    current.addToHistory("older");
    current.addToHistory("newer");
    const right = open("right");
    layout.focus("left"); // switching between panes must not overwrite Main
    input("\x1b[C");
    assert.equal(tui.getFocusedComponent(), current, "must not restore a hidden editor");
    input("\x1b[A");
    assert.equal(current.getText(), "newer");
    input("\x1b[A");
    assert.equal(current.getText(), "older");
    input("\x1b[B");
    assert.equal(current.getText(), "newer");
    input("\x1b[B");
    assert.equal(current.getText(), "");
    assert.equal(original.getText(), "");
    assert.equal(panelKeys.length, 2, "Main arrows are not sent to either sidebar");
    layout.focus("right");
    input("q");
    await right;
    assert.equal(tui.getFocusedComponent(), current);
    layout.focus("left");
    input("q");
    await left;
    assert.equal(tui.getFocusedComponent(), current);
  });
}

for (const fullscreen of [true, false]) {
  const mode = fullscreen ? "fullscreen" : "regular";
  test(`a background sidebar open cannot steal a Pi dialog's keyboard (${mode})`, async t => {
    const { tui, layout, original, input, open, closePane, panelKeys } = mount(t, fullscreen);
    const left = open("left");
    input("\x1b[C");
    const dialogKeys: string[] = [];
    const dialog = {
      render: () => ["Pi dialog"], invalidate() {},
      handleInput(data: string) { dialogKeys.push(data); },
    };
    const modal = tui.showOverlay(dialog, { width: 22 });
    const right = open("right"); // e.g. an incoming presentation while Pi awaits a response
    layout.focus("left");
    input("\x1b[A");
    input("\x1b[B");
    assert.equal(tui.getFocusedComponent(), dialog);
    assert.deepEqual(dialogKeys, ["\x1b[A", "\x1b[B"]);
    assert.deepEqual(panelKeys, ["\x1b[C"]);
    modal.hide();
    assert.equal(tui.getFocusedComponent(), original);
    layout.focus("right");
    assert.equal(layout.focusedEdge, "right", "pane is reusable when the modal closes");
    closePane.right!();
    closePane.left!();
    await Promise.all([left, right]);
  });

  test(`a close callback from a retired pane cannot unfocus its replacement (${mode})`, async t => {
    const { layout, open, closePane } = mount(t, fullscreen);
    const old = open("right");
    const staleClose = closePane.right!;
    staleClose();
    await old;
    const replacement = open("right");
    staleClose();
    assert.equal(layout.focusedEdge, "right");
    closePane.right!();
    await replacement;
  });
}

test("a late host overlay is discarded when the workspace closed before mounting completed", async t => {
  const { tui, layout, original, open, pendingOverlays } = mount(t, true, true);
  const opened = open("left");
  layout.dispose();
  pendingOverlays.shift()!();
  await opened;
  assert.equal(layout.has("left"), false);
  assert.equal(tui.hasOverlayEntries, false);
  assert.equal(tui.getFocusedComponent(), original);
});

test("disposing a focused workspace removes its overlays and returns input immediately", async t => {
  const { tui, layout, original, input, open } = mount(t, true);
  const left = open("left");
  const right = open("right");
  layout.dispose();
  assert.equal(tui.hasOverlayEntries, false);
  assert.equal(tui.getFocusedComponent(), original);
  input("main");
  assert.equal(original.getText(), "main");
  await Promise.all([left, right]);
});

test("the Main shortcut returns to the last open pane, falling back after it closes", async t => {
  const { layout, open, closePane } = mount(t, true);
  assert.equal(layout.focusLastPanel(), false);
  const left = open("left");
  const right = open("right");
  layout.focus("left");
  layout.chat();
  assert.equal(layout.focusLastPanel(), true);
  assert.equal(layout.focusedEdge, "left");
  closePane.left!();
  assert.equal(layout.focusLastPanel(), true);
  assert.equal(layout.focusedEdge, "right");
  closePane.right!();
  await Promise.all([left, right]);
  assert.equal(layout.focusLastPanel(), false);
});
