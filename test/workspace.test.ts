import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createExitControl, requestPresent } from "../extension/exit-control.ts";
import { writeRecord } from "../extension/registry.ts";
import { checkPendingLaunch, parallelWorkspace, presentWorkspace, returnToSource, withResumeLock, workspaceLauncher } from "../extension/workspace.ts";
import { currentClient, focusTmuxPane } from "../extension/tmux-focus.ts";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "panel-workspace-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "session.jsonl");
  writeFileSync(file, "");
  return { dir, file };
}

test("a simultaneous resume via a symlink cannot enter; failures release the lock", async t => {
  const { dir, file } = fixture(t);
  const alias = join(dir, "alias");
  symlinkSync(file, alias);
  await assert.rejects(withResumeLock(dir, file, async () => {
    await assert.rejects(withResumeLock(dir, alias, async () => assert.fail()), /already opening/);
    throw new Error("cancelled");
  }), /cancelled/);
  await withResumeLock(dir, alias, async () => {});
});

test("a Working target can accept a verified presentation but never a stale one", async t => {
  const target = { pid: 123, sessionFile: "/tmp/workspace", idle: false };
  const views: unknown[] = [];
  const channel = await createExitControl({ target: () => target, shutdown: () => assert.fail(), present: v => views.push(v) });
  t.after(() => channel.close());
  const view = { width: 44, filter: 1, start: 3, server: "80", pane: "%5" };
  await requestPresent(channel.registration, target, view);
  await assert.rejects(requestPresent(channel.registration, { ...target, sessionFile: "changed" }, view), /session changed/);
  await assert.rejects(requestPresent(channel.registration, target, { ...view, filter: 42 }), /Invalid/);
  assert.deepEqual(views, [view]);
});

test("multiple clients, occupied destinations and detached quit cannot redirect another client", () => {
  const client = "%1|11|client-a";
  assert.throws(() => currentClient("%1", () => client + "\n%1|12|client-b"), /exactly one/);
  assert.throws(() => focusTmuxPane("%1", "%2", client, args => {
    if (args[0] === "list-clients") return client;
    assert.equal(args[0], "display-message");
    return args.includes("%1") ? "$0|1|0|0|0|80|%1|100|" : "$1|1|0|0|0|80|%2|123|";
  }), /Shared/);
  assert.throws(() => returnToSource("%2", args => {
    if (args[0] === "list-clients") return client;
    assert.equal(args[0], "display-message");
    return process.pid + "|%1";
  }), /exactly one/);
});

test("a dead launch never switches client or kills anything", async t => {
  const { dir, file } = fixture(t);
  assert.doesNotThrow(() => checkPendingLaunch(file, () => "|$0|0"));
  const commands: string[] = [];
  await assert.rejects(parallelWorkspace({ source: "%1", registry: dir, agentDir: dir,
    signal: new AbortController().signal, view: { filter: 0, start: 0 },
    row: { key: "closed:file", state: "closed", cwd: dir, name: "target", updatedAt: 1, sessionFile: file },
    run: args => {
      commands.push(args[0]!);
      if (args[0] === "list-clients") return "%1|11|client-a";
      if (args[0] === "new-session") return "%2 123";
      if (args[0] === "set-option") return "";
      if (args.includes("%2")) return "123:1:1";
      return args.at(-1)?.includes("window_width") ? "140 40" : "$0|1|0|0|0|80|%1|100|";
    },
  }), /Workspace pi-[\w-]+ failed to start \(exit 1\)\. Original session unchanged/);
  assert.ok(commands.includes("new-session"));
  assert.ok(!commands.some(name => /switch|kill|swap/.test(name)));
});

async function launchedWorkspace(t: TestContext) {
  const { dir, file } = fixture(t);
  const client = "%1|11|client-a";
  const target = { pid: 123, sessionFile: file, sessionId: "matching", idle: false };
  const state = { server: "80", root: "123", dead: "0", pending: "", switched: false, restored: false, presentations: 0,
    client, leaveOnInspect: false, failSwitch: false };
  let onPresent = () => {};
  const channel = await createExitControl({
    target: () => target, shutdown: () => assert.fail(),
    present: () => { state.presentations++; onPresent(); },
  });
  t.after(() => channel.close());
  const record = { ...target, pane: "%2", cwd: dir, state: "working" as const, updatedAt: 1, exitControl: channel.registration };
  const controller = new AbortController();
  const { signal } = controller;
  const view = { filter: 0, start: 0 };
  const run = (args: string[]) => {
    if (args[0] === "list-clients") return state.client;
    if (args[0] === "new-session") return "%2 123";
    if (args[0] === "set-option") {
      if (args.includes("@pi_panel_pending")) state.pending = args.includes("-pu") ? "" : args[args.indexOf("@pi_panel_pending") + 1]!;
      if (args.includes("-wu") && args.includes("remain-on-exit")) state.restored = true;
      return "";
    }
    if (args[0] === "switch-client") {
      if (state.failSwitch) throw new Error("client unavailable");
      state.switched = true;
      return "";
    }
    assert.equal(args[0], "display-message");
    const source = args.includes("%1");
    // Switching panes in the source session leaves session_attached unchanged.
    if (!source && state.leaveOnInspect) state.client = "%3|11|client-a";
    const values: Record<string, string> = {
      window_width: "140", window_height: "40", pid: state.server, pane_id: source ? "%1" : "%2",
      session_id: source ? "$0" : "$1", session_attached: source ? "1" : "0", window_linked: "0", session_grouped: "0",
      pane_pid: source ? "100" : state.root, pane_dead: source ? "0" : state.dead, pane_dead_status: "1",
      "@pi_panel_pending": source ? "" : state.pending,
    };
    return args.at(-1)!.replace(/#\{([^}]+)\}/g, (_, key) => values[key] ?? "");
  };
  return { state, target, controller, onPresent: (action: () => void) => { onPresent = action; },
    launch: (sessionId = "matching") => {
      writeRecord(dir, { ...record, sessionId });
      return parallelWorkspace({ source: "%1", registry: dir, agentDir: dir, signal, view, run,
        row: { key: "closed:file", state: "closed", cwd: dir, name: "target", updatedAt: 1, sessionFile: file, sessionId: "matching" } });
    },
    present: () => presentWorkspace("%1", client, record, view, run, signal),
  };
}

test("a matching registry record cannot override a dead or replaced launch pane", async t => {
  for (const change of [{ dead: "1" }, { root: "456" }]) {
    const { state, launch } = await launchedWorkspace(t);
    Object.assign(state, change);
    await assert.rejects(launch(), /Workspace pi-[\w-]+ failed to start/);
    assert.equal(state.presentations, 0);
    assert.equal(state.restored, false);
    assert.equal(state.switched, false);
  }
});

test("a parallel launch refuses a different session at the same path", async t => {
  const { state, launch } = await launchedWorkspace(t);
  await assert.rejects(launch("replacement"), /session changed/i);
  assert.equal(state.presentations, 0);
  assert.equal(state.switched, false);
});

test("a failed handshake keeps launch diagnostics until a later verified switch", async t => {
  const { state, launch, target, present } = await launchedWorkspace(t);
  const file = target.sessionFile;
  target.sessionFile = "different";
  await assert.rejects(launch(), /Workspace pi-[\w-]+.*session changed/);
  assert.equal(state.switched, false);
  assert.equal(state.restored, false);
  const retry = () => checkPendingLaunch(file, () => state.pending + "|$1|0");
  assert.throws(retry, /Already starting/);
  target.sessionFile = file;
  await present();
  assert.equal(state.switched, true);
  assert.equal(state.restored, true);
  assert.doesNotThrow(retry);
});

test("an already cancelled switch never presents on the target", async t => {
  const { state, controller, present } = await launchedWorkspace(t);
  controller.abort();
  await assert.rejects(present(), { name: "AbortError" });
  assert.equal(state.presentations, 0);
  assert.equal(state.switched, false);
});

test("leaving the source during the initial route check prevents presentation", async t => {
  const { state, present } = await launchedWorkspace(t);
  state.leaveOnInspect = true;
  await assert.rejects(present(), /client/);
  assert.equal(state.presentations, 0);
  assert.equal(state.switched, false);
});

test("leaving the source during the final route check prevents switching", async t => {
  const { state, onPresent, present } = await launchedWorkspace(t);
  onPresent(() => { state.leaveOnInspect = true; });
  await assert.rejects(present(), /client/);
  assert.equal(state.presentations, 1);
  assert.equal(state.switched, false);
});

test("a failed client switch preserves the launch marker until retry", async t => {
  const { state, launch, present } = await launchedWorkspace(t);
  state.failSwitch = true;
  await assert.rejects(launch(), /client unavailable/);
  assert.equal(state.switched, false);
  assert.ok(state.pending);
  assert.equal(state.restored, false);
  state.failSwitch = false;
  await present();
  assert.equal(state.switched, true);
  assert.equal(state.pending, "");
  assert.equal(state.restored, true);
});

test("a ready parallel launch clears its marker and restores exit behavior", async t => {
  const { state, launch } = await launchedWorkspace(t);
  await launch();
  assert.equal(state.presentations, 1);
  assert.equal(state.restored, true);
  assert.equal(state.pending, "");
  assert.equal(state.switched, true);
});

test("a shell-hosted live Pi can switch without touching the pane's launch options", async t => {
  const { state, present } = await launchedWorkspace(t);
  state.root = "456";
  await present();
  assert.equal(state.switched, true);
  assert.equal(state.restored, false);
});

test("a respawn or server change during presentation cannot redirect focus", async t => {
  for (const change of [{ root: "456" }, { server: "81" }]) {
    const { state, onPresent, present } = await launchedWorkspace(t);
    onPresent(() => { Object.assign(state, change); });
    await assert.rejects(present(), /changed/);
    assert.equal(state.presentations, 1);
    assert.equal(state.switched, false);
  }
});

test("parallel resume distinguishes script installations, bundled executables, and removed launchers", () => {
  const exists = (path: string) => ["/bin/node", "/bin/bun", "/bin/pi", "/package/dist/cli.js"].includes(path);
  assert.deepEqual(workspaceLauncher("/bin/node", "/package/dist/cli.js", false, exists), ["/bin/node", "/package/dist/cli.js"]);
  assert.deepEqual(workspaceLauncher("/bin/bun", "/package/dist/cli.js", true, exists), ["/bin/bun", "/package/dist/cli.js"]);
  assert.deepEqual(workspaceLauncher("/bin/pi", "/$bunfs/root/pi", true, exists), ["/bin/pi"]);
  assert.deepEqual(workspaceLauncher("/bin/pi", "B:\\~BUN\\root\\pi", true, exists), ["/bin/pi"]);
  assert.deepEqual(workspaceLauncher("/bin/pi", "/bin/pi", false, exists), ["/bin/pi"]);
  assert.deepEqual(workspaceLauncher("/bin/node", "/removed/pi", false, exists), ["pi"]);
});
