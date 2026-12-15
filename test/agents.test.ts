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
  const ctx = { ui: { notify: (message: string) => calls.push(["notify", message]) } };
  const panel = new RightPanel({ terminal: { rows: 32, columns: 140 }, requestRender() {} } as any, theme, ctx as any,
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
  assert.match(render(), /❯ Deny/);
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
  agents.rows[1] = { ...waiting, question: { id: "new-question", method: "confirm", title: "Allow?" } };
  mouse("click");
  assert.deepEqual(opened, ["approval", undefined], "an unseen question cannot inherit the old status click");
  agents.updateWidget(ui);
  widget.render(60);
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

test("a new approval cannot submit Allow before its selected option has been displayed", t => {
  const { panel, agents, render, calls } = mount();
  t.after(() => panel.dispose());
  agents.rows[0]!.question = { id: "confirm", method: "confirm", title: "Proceed?" };
  panel.show("agents", "alpha");
  panel.handleInput("\x1b[B");
  panel.handleInput("\r");
  assert.deepEqual(calls, []);
  assert.match(render(), /❯ Allow/);
  panel.handleInput("\r");
  assert.deepEqual(calls, [["alpha", "confirm", true]]);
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
  panel.handleInput("\r");
  assert.deepEqual(calls, [], "the choice is still offscreen until the next paint");
  assert.match(render(), /❯ Allow/);
  panel.handleInput("\r");
  assert.deepEqual(calls, [["alpha", "long", true]]);
});

test("a pending steer can receive preflight answers, each submitted only once", async t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  const sent = Promise.withResolvers<void>();
  const first = Promise.withResolvers<void>();
  agents.feed!.send = () => sent.promise;
  agents.feed!.respond = async (...args) => {
    calls.push(args);
    if (args[1] === "first") await first.promise;
  };
  const key = (k: string) => panel.handleInput(k);
  const alpha = agents.rows[0]!;
  key("\r"); key("instruction"); key("\r");
  alpha.question = { id: "first", method: "confirm", title: "Proceed?" };
  panel.update(); key("\r");
  assert.match(render(), /❯ Deny/);
  key("\r"); key("\r");
  assert.deepEqual(calls, [["alpha", "first", false]]);
  alpha.question = { id: "second", method: "input", title: "Scope?" };
  panel.update(); key("\r"); key("local"); key("\r");
  assert.deepEqual(calls, [["alpha", "first", false], ["alpha", "second", "local"]]);
  delete alpha.question;
  first.resolve(); sent.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(render(), /Sending/);
});

test("deferring a question with Esc still protects the worker draft when the question expires", t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  panel.show("agents", "alpha");
  panel.handleInput("private-draft");
  const alpha = agents.rows[0]!;
  alpha.question = { id: "short", method: "input", title: "Scope?" };
  panel.update(); panel.handleInput("\r"); panel.handleInput("\x1b");
  assert.match(render(), /Enter to answer/);
  delete alpha.question;
  panel.update(); panel.handleInput("\r");
  assert.deepEqual(calls, []);
  assert.match(render(), /private-draft/);
});

test("a prompt expiring before the coalesced update cannot redirect Ctrl+C to the worker draft", t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  panel.show("agents", "alpha");
  panel.handleInput("private-draft");
  const alpha = agents.rows[0]!;
  alpha.question = { id: "short", method: "confirm", title: "Proceed?" };
  panel.update(); panel.handleInput("\r");
  assert.match(render(), /❯ Deny/);
  delete alpha.question;
  panel.handleInput("\x03");
  panel.update(); panel.handleInput("\r");
  assert.deepEqual(calls, []);
  assert.match(render(), /private-draft/);
});

test("a keystroke meant for an expired answer editor cannot activate list shortcuts", t => {
  const { panel, agents, calls } = mount();
  t.after(() => panel.dispose());
  agents.rows[0]!.question = { id: "short", method: "input", title: "Scope?" };
  panel.show("agents", "alpha");
  delete agents.rows[0]!.question;
  panel.handleInput("q");
  assert.deepEqual(calls, []);
});

test("a same-name replacement during a send cannot inherit the open composer", async t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  const sent = Promise.withResolvers<void>();
  agents.feed!.send = async (id, text) => { calls.push([id, text]); await sent.promise; };
  agents.rows[0]!.sessionId = "original";
  panel.show("agents", "alpha");
  panel.handleInput("one"); panel.handleInput("\r");
  agents.rows[0] = { ...row("new"), name: "alpha", sessionId: "different" };
  panel.update();
  panel.handleInput("two"); panel.handleInput("\r");
  sent.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [["alpha", "one"]]);
  assert.doesNotMatch(render(), /two/);
});

test("painted agent hits cannot install an approval behind Side after a tab switch", t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  agents.rows[1]!.question = { id: "q", method: "confirm", title: "Continue?" };
  panel.update();
  const y = render().split("\n").findIndex(line => line.includes("beta"));
  panel.pointer(4, 0);
  panel.pointer(6, y);
  panel.handleInput("\x03");
  assert.equal(panel.tab, "side");
  assert.deepEqual(calls, []);
});

test("resizing an approval below the space for choices blocks Enter until they are visible", t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  agents.rows[0]!.question = { id: "confirm", method: "confirm", title: "Proceed?" };
  panel.show("agents", "alpha");
  panel.handleInput("\x1b[B");
  assert.doesNotMatch(panel.render(theme, 46, 6).join("\n"), /Allow/);
  panel.handleInput("\r");
  assert.deepEqual(calls, []);
  assert.match(render(), /❯ Allow/);
  panel.handleInput("\r");
  assert.deepEqual(calls, [["alpha", "confirm", true]]);
});

test("failed select answers never create invisible text drafts", async t => {
  const { panel, agents, render } = mount();
  t.after(() => panel.dispose());
  agents.rows[0]!.question = { id: "choice", method: "select", title: "Which?", options: ["red", "blue"] };
  agents.feed!.respond = async () => { throw new Error("delivery failed"); };
  panel.show("agents", "alpha");
  assert.match(render(), /❯ red/);
  panel.handleInput("\r");
  await new Promise(resolve => setImmediate(resolve));
  assert.match(render(), /delivery failed/);
  assert.equal(panel.hasDraft, false);
});

test("a late reply failure leaves the next prompt and its draft alone", async t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  const first = Promise.withResolvers<void>();
  agents.feed!.respond = () => first.promise;
  const alpha = agents.rows[0]!;
  alpha.question = { id: "first", method: "input", title: "First?" };
  panel.show("agents", "alpha");
  panel.handleInput("old-answer"); panel.handleInput("\r");
  alpha.question = { ...alpha.question, id: "next", title: "Next?" };
  panel.update(); panel.handleInput("\r"); panel.handleInput("new-draft");
  first.reject(new Error("expired first"));
  await new Promise(resolve => setImmediate(resolve));
  const frame = render();
  assert.match(frame, /new-draft[\s\S]*Enter reply/);
  assert.doesNotMatch(frame, /old-answer|expired first/);
  assert.deepEqual(calls, [["notify", "Error: expired first"]]);
});

test("a wrapped selection keeps its marker and the full option remains readable in a short pane", t => {
  const { panel, agents, calls } = mount();
  t.after(() => panel.dispose());
  const option = "Local only " + "长选项文字 ".repeat(28) + "end-of-option";
  agents.rows[0]!.question = { id: "long", method: "select", title: "Scope?", options: ["no", option, "other"] };
  panel.show("agents", "alpha");
  const paint = () => stripTerminalSequences(panel.render(theme, 32, 12).join("\n"));
  panel.handleInput("\x1b[B");
  for (const height of [7, 8, 11, 14]) {
    const lines = panel.render(theme, 32, height);
    assert.match(lines.join("\n"), /❯ Local only/);
    assert.ok(lines.every(line => visibleWidth(line) <= 32));
  }
  assert.match(paint(), /end-of-option/);
  panel.handleInput("\x1b[5~");
  assert.match(paint(), /长选项文字[\s\S]*More below/);
  panel.handleInput("\r"); panel.handleInput("\r");
  assert.deepEqual(calls, []);
  assert.match(paint(), /❯ Local only/);
  panel.handleInput("\r");
  assert.deepEqual(calls, [["alpha", "long", option]]);
});

test("a failed send restores the draft before accepting a retry", async t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  agents.feed!.send = async (_id, text) => { calls.push(text); throw new Error("failed"); };
  panel.handleInput("\r"); panel.handleInput("retry"); panel.handleInput("\r");
  await new Promise(resolve => setImmediate(resolve));
  panel.handleInput("\r");
  assert.deepEqual(calls, ["retry"]);
  assert.match(render(), /retry/);
  panel.handleInput("\r");
  assert.deepEqual(calls, ["retry", "retry"]);
});

test("reopening a worker from the list cannot submit a hidden draft on a second Enter", t => {
  const { panel, calls, render } = mount();
  t.after(() => panel.dispose());
  panel.handleInput("\r");
  panel.handleInput("saved");
  panel.handleInput("\x1b[Z");
  assert.doesNotMatch(render(), /saved/);
  panel.handleInput("\r"); panel.handleInput("\r");
  assert.deepEqual(calls, []);
  assert.match(render(), /saved/);
  panel.handleInput("\r");
  assert.deepEqual(calls, [["alpha", "saved", false]]);
});

test("a replacement launch cannot receive the previous worker's stop keys before repaint", t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  render();
  agents.rows[0] = { ...row("replacement"), name: "alpha" };
  panel.update();
  panel.handleInput("x"); panel.handleInput("x");
  assert.deepEqual(calls, []);
  render();
  panel.handleInput("x"); panel.handleInput("x");
  assert.deepEqual(calls, [["stop", "replacement"]]);
});

test("rapid Enter cannot submit a prefilled editor before it has been displayed", t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  agents.rows[0]!.question = { id: "edit", method: "editor", title: "Review", message: "prefilled" };
  panel.update();
  panel.handleInput("\r"); panel.handleInput("\r");
  assert.deepEqual(calls, []);
  assert.match(render(), /prefilled/);
  assert.doesNotMatch(panel.render(theme, 46, 7).join("\n"), /prefilled/);
  panel.handleInput("\r");
  assert.deepEqual(calls, []);
  assert.match(render(), /prefilled/);
  panel.handleInput("\r");
  assert.deepEqual(calls, [["alpha", "edit", "prefilled"]]);
});

test("expiry followed by a burst of typing cannot stop the agent or hide the list before repaint", t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  agents.rows[0]!.question = { id: "ask", method: "input", title: "Scope?" };
  panel.show("agents", "alpha");
  assert.match(render(), /Scope/);
  delete agents.rows[0]!.question;
  panel.update();
  for (const key of ["x", "x", "q"]) panel.handleInput(key);
  assert.deepEqual(calls, []);
  assert.match(render(), /Enter chat/);
  panel.handleInput("q");
  assert.deepEqual(calls, ["hide"]);
});

test("typing into an expired question cannot stop a replacement launch before repaint", t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  agents.rows[0]!.question = { id: "old", method: "input", title: "Scope?" };
  panel.show("agents", "alpha");
  assert.match(render(), /Scope/);
  agents.rows[0] = { ...row("replacement"), name: "alpha" };
  panel.update();
  panel.handleInput("x"); panel.handleInput("x");
  assert.deepEqual(calls, []);
});

test("rapid Enter after an answer cannot submit a worker draft still covered by the approval", async t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  const alpha = agents.rows[0]!;
  panel.show("agents", "alpha");
  panel.handleInput("worker-draft");
  alpha.question = { id: "approve", method: "confirm", title: "Proceed?" };
  panel.update(); panel.handleInput("\r");
  assert.match(render(), /❯ Deny/);
  agents.feed!.respond = async (...args) => { calls.push(args); delete alpha.question; };
  panel.handleInput("\r");
  await new Promise(resolve => setImmediate(resolve));
  panel.handleInput("\r");
  assert.deepEqual(calls, [["alpha", "approve", false]]);
  assert.doesNotMatch(panel.render(theme, 46, 7).join("\n"), /worker-draft/);
  panel.handleInput("\x03");
  assert.ok(panel.hasDraft);
  panel.handleInput("\r");
  assert.deepEqual(calls, [["alpha", "approve", false]]);
  assert.match(render(), /worker-draft/);
  panel.handleInput("\r");
  assert.deepEqual(calls, [["alpha", "approve", false], ["alpha", "worker-draft", false]]);
});

test("a replacement prompt cannot turn Ctrl+C for the displayed reply into a stop", t => {
  const { panel, agents, calls, render } = mount();
  t.after(() => panel.dispose());
  const alpha = agents.rows[0]!;
  alpha.question = { id: "first", method: "input", title: "First?" };
  panel.show("agents", "alpha");
  panel.handleInput("old-draft");
  assert.match(render(), /old-draft/);
  alpha.question = { id: "second", method: "confirm", title: "Second?" };
  panel.update();
  panel.handleInput("\x03"); panel.handleInput("\x03");
  assert.deepEqual(calls, []);
  panel.handleInput("\r"); panel.handleInput("\r");
  assert.deepEqual(calls, []);
  assert.match(render(), /❯ Deny/);
  panel.handleInput("\r");
  assert.deepEqual(calls, [["alpha", "second", false]]);
});
