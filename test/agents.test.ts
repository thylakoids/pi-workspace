import { test } from "node:test";
import assert from "node:assert/strict";
import { initTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { Agents, renderAgentStatus, type AgentRow, type AgentFeed } from "../extension/agents.ts";
import { RightPanel } from "../extension/right.ts";

const row = (id: string): AgentRow => ({ id, name: id, task: id, startedAt: Date.now(), state: "running" });

test("the runtime snapshot protects pending delivery immediately and releases its listener", () => {
  const agents = new Agents();
  let notify: (() => void) | undefined;
  const snapshot = { rows: [row("alpha")], pending: 0 };
  agents.feed = { snapshot: () => structuredClone(snapshot), subscribe(f: () => void) {
    assert.equal(notify, undefined); notify = f; return () => { notify = undefined; };
  } } as AgentFeed;
  const busy: boolean[] = [];
  agents.connect(() => busy.push(agents.busy), () => assert.fail("automatic focus"));
  snapshot.rows[0]!.state = "done";
  snapshot.pending = 1;
  notify!();
  assert.equal(agents.busy, true);
  snapshot.pending = 0;
  notify!();
  assert.deepEqual(busy, [true, false]);
  agents.dispose();
  assert.equal(notify, undefined);
  assert.equal(agents.show, undefined);
});

initTheme("dark");
const theme = { fg: (_: string, s: string) => s, bg: (_: string, s: string) => s, bold: (s: string) => s } as Theme;
function mount() {
  const agents = new Agents();
  agents.rows = [row("alpha"), row("beta")];
  const calls: unknown[] = [];
  agents.feed = { history: async () => [], respond: async (...args: unknown[]) => { calls.push(args); },
    send: async (...args: unknown[]) => { calls.push(args); },
    interrupt: async (id: string) => { calls.push(["stop", id]); } } as AgentFeed;
  const panel = new RightPanel({ terminal: { rows: 32, columns: 140 }, requestRender() {} } as any, theme, {} as any,
    { lines: [] } as any, agents, () => {}, () => {});
  panel.mount(() => { calls.push("hide"); panel.dispose(); }).show("agents");
  panel.setFocused(true);
  const render = () => stripTerminalSequences(panel.render(theme, 46, 26).join("\n"));
  return { agents, calls, panel, render };
}

test("switching tasks keeps drafts separate and stale approvals cannot answer a replacement request", t => {
  const { panel, agents, render, calls } = mount();
  t.after(() => panel.dispose());
  const key = (k: string) => panel.handleInput(k);
  key("\r"); key("draft-alpha"); key("\x1b");
  assert.match(render(), /draft-alpha/);
  key("\x1b[Z"); key("j"); key("\r"); key("draft-beta");
  assert.match(render(), /draft-beta/);
  assert.doesNotMatch(render(), /draft-alpha/);
  key("\x1b[Z"); key("k"); key("\r");
  assert.match(render(), /draft-alpha/);
  const alpha = agents.rows[0]!;
  alpha.question = { id: "q1", method: "confirm", title: "Confirm?" };
  panel.update(); key("\r");
  assert.match(render(), /Deny/);
  key("\x1b[B");
  alpha.question = { ...alpha.question, id: "q2" };
  panel.update(); key("\r");
  assert.deepEqual(calls, []);
  key("\r");
  assert.deepEqual(calls, [["alpha", "q2", false]]);
});

test("late history from a previously selected launch cannot replace current text", async t => {
  const { panel, agents, render } = mount();
  t.after(() => panel.dispose());
  await Promise.resolve();
  const deferred = Promise.withResolvers<any[]>();
  agents.feed!.history = id => id === "alpha" ? deferred.promise : Promise.resolve([{ kind: "user", text: "current-message" }]);
  panel.update(); panel.handleInput("j");
  await new Promise(resolve => setImmediate(resolve));
  assert.match(render(), /current-message/, "beta must render even if alpha has not returned");
  deferred.resolve([{ kind: "user", text: "stale-message" }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(render(), /current-message/);
  assert.doesNotMatch(render(), /stale-message/);
});

test("only list q hides, drafts own Ctrl+D and Ctrl+C, and stopping names the selected launch", t => {
  const { panel, calls, render } = mount();
  t.after(() => panel.dispose());
  const key = (k: string) => panel.handleInput(k);
  key("\r"); key("q"); key("draft"); key("\x01"); key("\x04");
  assert.match(render(), /draft/);
  assert.deepEqual(calls, []);
  key("\x03");
  assert.doesNotMatch(render(), /draft|Stop agent/);
  key("keep"); key("\x1b[Z"); key("x");
  assert.match(render(), /Stop agent.*x again/);
  key("\x1b"); key("q");
  assert.deepEqual(calls, ["hide"]);
  assert.ok(panel.hasDraft);
  panel.mount(() => assert.fail()).show("agents");
  panel.setFocused(true);
  key("j"); key("x"); key("x");
  assert.deepEqual(calls, ["hide", ["stop", "beta"]]);
});

test("hiding during a question never replies, and answer drafts survive a round trip", t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  const key = (k: string) => panel.handleInput(k);
  const alpha = agents.rows[0]!;
  alpha.question = { id: "choice", method: "select", title: "Pick one", options: ["red", "blue"] };
  panel.update(); key("\r");
  assert.match(render(), /❯ red[\s\S]*blue/);
  key("\x04");
  assert.deepEqual(calls, ["hide"]);
  panel.mount(() => assert.fail()).show("agents");
  panel.setFocused(true);
  alpha.question = { id: "input", method: "input", title: "Which one?" };
  panel.update(); key("\r"); key("draft"); key("\x1b"); key("\r");
  assert.match(render(), /draft/);
  key("\x03"); assert.deepEqual(calls, ["hide"]);
  key("\x03"); assert.deepEqual(calls, ["hide", ["alpha", "input", null]]);
});

test("Ctrl+D used to hide cannot immediately quit Main, later input stays native", t => {
  const { panel } = mount();
  t.after(() => panel.dispose());
  let now = 10;
  t.mock.method(performance, "now", () => now);
  panel.handleInput("\x04");
  assert.ok(panel.consumeHideRepeat("\x04"));
  now += 600;
  assert.equal(panel.consumeHideRepeat("\x04"), false);
  panel.mount(() => panel.dispose());
  panel.handleInput("\x04");
  assert.equal(panel.consumeHideRepeat("a"), false);
  assert.equal(panel.consumeHideRepeat("\x04"), false);
});

test("a split paste in the task list cannot activate shortcuts", t => {
  const { panel, calls } = mount();
  t.after(() => panel.dispose());
  for (const data of ["\x1b[200~", "x", "x", "q", "\x1b[201~"]) panel.handleInput(data);
  assert.deepEqual(calls, []);
});

test("focus clicks cannot hide the right pane, change tabs or open an agent editor", t => {
  const { panel, render, calls } = mount();
  t.after(() => panel.dispose());
  const lines = render().split("\n");
  const beta = lines.findIndex(line => line.includes("beta"));
  panel.pointer(45, 0, 0, true);
  panel.pointer(4, 0, 0, true);
  assert.deepEqual(calls, []);
  assert.equal(panel.tab, "agents");
  panel.pointer(6, beta, 0, true);
  assert.match(render(), /❯ .*beta/);
  assert.match(render(), /Enter chat/);
  panel.pointer(6, beta);
  assert.match(render(), /Enter steer/);
  panel.handleInput("draft");
  panel.pointer(6, beta, 0, true);
  assert.match(render(), /draft/);
  panel.pointer(4, 0);
  assert.equal(panel.tab, "side");
  panel.pointer(45, 0);
  assert.deepEqual(calls, ["hide"]);
});

test("Main shows live elapsed time and RPC state only, with bounded lines and no control sequences", () => {
  const worker = { ...row("研发\n任务\x1b[31m"), task: "secret prompt", startedAt: 0, detail: "read" };
  const ask = { ...row("approval"), question: { id: "q", method: "input" as const, title: "private question" } };
  const lines = renderAgentStatus(theme, [worker, ask], 60, 32, 788000).lines.join("\n");
  assert.match(lines, /Subagents · 1 running · 1 waiting/);
  assert.match(lines, /13:08  研发 任务 +read/);
  assert.match(lines, /\? 00:00  approval +Waiting for you/);
  assert.doesNotMatch(lines, /secret|private|\x1b/);
  for (const width of [1, 12, 24, 48, 90]) {
    const small = renderAgentStatus(theme, [worker, row("other"), ask], width, 12).lines;
    assert.equal(small.length, 3);
    assert.ok(small.every(line => visibleWidth(line) <= width));
    if (width >= 48) {
      assert.match(small[1]!, /approval/);
      assert.match(small[2]!, /\+2 more/);
    }
  }
});

test("Main mounts one widget for concurrent workers and removes it on settlement or shutdown", t => {
  const agents = new Agents();
  t.after(() => agents.dispose());
  const calls: string[] = [];
  let widget: any;
  const ui = { setWidget(key: string, build?: Function, options?: any) {
    assert.equal(key, "subagent-status");
    if (build) assert.equal(options.placement, "aboveEditor");
    calls.push(build ? "mount" : "remove");
    widget?.dispose();
    widget = build?.({ terminal: { rows: 32 }, requestRender() {} }, theme);
  } } as any;
  agents.rows = [{ ...row("previous"), state: "failed" }];
  agents.updateWidget(ui);
  assert.deepEqual(calls, []);
  agents.rows.push(row("alpha"), row("beta"));
  agents.updateWidget(ui);
  assert.match(widget.render(72).join("\n"), /alpha[\s\S]*beta/);
  agents.rows[1]!.state = "done";
  agents.updateWidget(ui);
  assert.doesNotMatch(widget.render(72).join("\n"), /alpha|previous/);
  agents.rows[2]!.state = "interrupted";
  agents.updateWidget(ui);
  assert.deepEqual(calls, ["mount", "remove"]);
  agents.rows.push(row("resumed"));
  agents.updateWidget(ui);
  agents.dispose();
  assert.deepEqual(calls, ["mount", "remove", "mount", "remove"]);
});

test("Main widget clicks follow the painted launch, including waiting-first and overflow rows", t => {
  const agents = new Agents();
  t.after(() => agents.dispose());
  const opened: (string | undefined)[] = [];
  agents.show = name => opened.push(name);
  let widget: any;
  const ui = { setWidget(_: string, build?: Function) {
    widget?.dispose();
    widget = build?.({ terminal: { rows: 12 }, requestRender() {} }, theme);
  } } as any;
  const waiting = { ...row("approval"), state: "waiting" as const };
  agents.rows = [row("first"), waiting];
  agents.updateWidget(ui);
  const mouse = (type: string, y = 1, button = "left") => widget.handleMouse({ type, button, y });
  assert.match(widget.render(60)[1], /approval/);
  mouse("press"); mouse("click");
  mouse("press", 2); mouse("click", 2);
  assert.deepEqual(opened, ["approval", undefined]);
  mouse("press"); mouse("drag"); mouse("click");
  mouse("press", 1, "right"); mouse("click", 1, "right");
  mouse("press");
  agents.rows[1] = { ...waiting, id: "replacement" };
  agents.updateWidget(ui);
  mouse("click"); // Same name, new launch, no repaint yet.
  widget.render(60);
  mouse("press");
  agents.rows[1]!.state = "done";
  agents.updateWidget(ui);
  assert.match(widget.render(60)[1], /first/);
  mouse("click");
  assert.deepEqual(opened, ["approval", undefined]);
});

test("an in-flight send never blocks another composer", async t => {
  const { agents, panel, render, calls } = mount();
  t.after(() => panel.dispose());
  const response = Promise.withResolvers<void>();
  agents.feed!.send = async (id, text) => {
    calls.push([id, text]);
    if (id === "alpha") return response.promise;
  };
  const key = (k: string) => panel.handleInput(k);
  key("\r"); key("one"); key("\r");
  key("\x1b[Z"); key("j"); key("\r"); key("two");
  assert.match(render(), /two/);
  key("\r");
  assert.deepEqual(calls, [["alpha", "one"], ["beta", "two"]]);
  response.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(render(), /Sending/);
});

test("a reply draft belongs to its own launch even when two workers reuse a request id", t => {
  const { panel, agents, render, calls } = mount();
  t.after(() => panel.dispose());
  for (const agent of agents.rows) agent.question = { id: "1", method: "input", title: agent.name };
  panel.update();
  const key = (k: string) => panel.handleInput(k);
  key("\r"); key("alpha-only"); key("\x1b"); key("\x1b[Z"); key("j"); key("\r");
  assert.doesNotMatch(render(), /alpha-only/);
  key("beta-only"); key("\r");
  assert.deepEqual(calls, [["beta", "1", "beta-only"]]);
});

test("expired questions never send a draft left in the worker composer", t => {
  const { panel, agents, render, calls } = mount();
  t.after(() => panel.dispose());
  panel.handleInput("\r"); panel.handleInput("unsent");
  agents.rows[0]!.question = { id: "short", method: "input", title: "scope" };
  panel.update(); panel.handleInput("\r");
  delete agents.rows[0]!.question;
  panel.update(); panel.handleInput("\r");
  assert.deepEqual(calls, []);
  assert.match(render(), /unsent/);
});

test("off-screen Agents actions reveal the selected row before opening or stopping it", t => {
  const { agents, panel, calls, render } = mount();
  t.after(() => panel.dispose());
  agents.rows.push(...Array.from({ length: 8 }, (_, i) => row("more-" + i)));
  render();
  for (const key of ["x", "\r", "\x1b[C"]) {
    panel.pointer(6, 2, 1);
    assert.doesNotMatch(render(), /❯ .*alpha/);
    panel.handleInput(key);
    const visible = render();
    assert.match(visible, /❯ .*alpha/);
    assert.match(visible, /Enter chat/);
    assert.doesNotMatch(visible, /Stop agent/);
  }
  assert.deepEqual(calls, []);
});

test("clicking a waiting agent opens the same confirmation as Enter and never submits it", t => {
  const { panel, agents, render, calls } = mount();
  t.after(() => panel.dispose());
  agents.rows[1]!.question = { id: "confirm-1", method: "confirm", title: "Allow this operation?" };
  panel.update();
  const line = render().split("\n").findIndex(text => text.includes("beta"));
  panel.pointer(6, line);
  assert.match(render(), /Deny/);
  assert.match(render(), /Allow/);
  assert.deepEqual(calls, []);
});

test("a reused worker name cannot inherit another session's unsent draft", t => {
  const { panel, agents, render, calls } = mount();
  t.after(() => panel.dispose());
  panel.handleInput("\r");
  panel.handleInput("only-for-original-alpha");
  agents.rows[0] = { ...agents.rows[0]!, id: "replacement-alpha" };
  panel.update();
  panel.show("agents", "alpha");
  assert.doesNotMatch(render(), /only-for-original-alpha/);
  panel.handleInput("\r");
  assert.deepEqual(calls, []);
  assert.equal(panel.hasDraft, false, "an unreachable draft must not block workspace navigation");
});

test("the same saved worker session keeps its draft when it resumes in a new launch", t => {
  const { panel, agents, render, calls } = mount();
  t.after(() => panel.dispose());
  agents.rows[0]!.sessionId = "stable-conversation";
  panel.show("agents", "alpha");
  panel.handleInput("keep-for-this-conversation");
  agents.rows[0] = { ...agents.rows[0]!, id: "resumed-alpha" };
  panel.update();
  panel.show("agents", "alpha");
  assert.match(render(), /keep-for-this-conversation/);
  panel.handleInput("\r");
  assert.deepEqual(calls, [["resumed-alpha", "keep-for-this-conversation", false]]);
});

test("a changed question cannot open via a not-yet-repainted worker hit", t => {
  const { panel, agents, render, calls } = mount();
  t.after(() => panel.dispose());
  agents.rows[1]!.question = { id: "old-q", method: "confirm", title: "Old request" };
  panel.update();
  const y = render().split("\n").findIndex(line => line.includes("beta"));
  agents.rows[1]!.question = { id: "new-q", method: "confirm", title: "New request" };
  panel.pointer(6, y);
  assert.doesNotMatch(render(), /❯ Deny/);
  panel.pointer(6, y);
  assert.match(render(), /❯ Deny/);
  assert.deepEqual(calls, []);
});

test("opening a named waiting agent jumps straight to the same confirmation as a row click", t => {
  const { panel, agents, render, calls } = mount();
  t.after(() => panel.dispose());
  agents.rows[1]!.question = { id: "q", method: "confirm", title: "Continue?" };
  panel.show("agents", "beta");
  assert.match(render(), /❯ Deny/);
  assert.deepEqual(calls, [], "jumping to a prompt never responds");
});

test("Enter first reveals the choice when reading scrolled approval details", t => {
  const { panel, agents, render, calls } = mount();
  t.after(() => panel.dispose());
  agents.rows[0]!.question = { id: "long", method: "confirm", title: "Continue?",
    message: Array.from({ length: 60 }, (_, i) => "Description " + i).join("\n") };
  panel.update();
  panel.handleInput("\r");
  panel.handleInput("\x1b[B");
  assert.match(render(), /❯ Allow/);
  panel.handleInput("\x1b[5~");
  assert.doesNotMatch(render(), /❯ Allow/);
  panel.handleInput("\r");
  assert.deepEqual(calls, [], "a confirmation must not be submitted while the choice is offscreen");
  assert.match(render(), /❯ Allow/);
  panel.handleInput("\r");
  assert.deepEqual(calls, [["alpha", "long", true]]);
});
