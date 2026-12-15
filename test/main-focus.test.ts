import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Editor, TuiAltScreen, TuiMainScreen, type Terminal } from "@earendil-works/pi-tui";
import { WorkspaceLayout } from "../extension/sidebar.ts";

function mount(t: TestContext, fullscreen: boolean) {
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

  const context = { ui: { custom(build: Function, options: any) {
    let finish!: () => void;
    const done = new Promise<void>(resolve => { finish = resolve; });
    const component = build(tui, {}, {}, () => { handle.hide(); finish(); });
    const handle = tui.showOverlay(component, options.overlayOptions());
    options.onHandle(handle);
    return done;
  } } } as unknown as ExtensionContext;
  const panelKeys: string[] = [];
  const open = (edge: "left" | "right") => layout.open(context, edge, true, (_tui, _theme, close) => ({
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
  return { tui, layout, original, input: (data: string) => input(data), open, replace, panelKeys };
}

for (const fullscreen of [true, false]) {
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
