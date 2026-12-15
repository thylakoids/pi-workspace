import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { readRecord, type RegistryRecord } from "./registry.ts";
import { currentClient, focusTmuxPane, verifyRoute, type RunTmux } from "./tmux-focus.ts";
import { requestPresent, type PanelView } from "./exit-control.ts";
import type { SessionRow } from "./types.ts";

function fileKey(file: string): string {
  return createHash("sha256").update(realpathSync(file)).digest("hex");
}

/** Both native resume and parallel launches take the same per-file lock. */
export async function withResumeLock(dir: string, file: string, action: () => Promise<void>): Promise<void> {
  const key = fileKey(file);
  const lock = join(dir, "resume-" + key + ".lock");
  mkdirSync(dir, { recursive: true });
  try { writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("Session already opening. Lock: " + lock);
    throw error;
  }
  try { await action(); } finally { unlinkSync(lock); }
}

/** Bun bundles carry a virtual argv[1]; it is not a CLI argument on relaunch. */
export function workspaceLauncher(executable: string, entry: string | undefined, bun: boolean,
  exists: (path: string) => boolean = existsSync): string[] {
  if (exists(executable)) {
    if (entry === executable || (bun && entry && /(?:^|[\\/])(?:\$bunfs|~BUN)[\\/]/i.test(entry))) return [executable];
    if (entry && exists(entry)) return [executable, entry];
  }
  // The original entry can disappear during an install/update while Pi is running.
  return ["pi"];
}

/** Never replay prompts, credentials, --approve or arbitrary CLI arguments. */
function launchArgs(agentDir: string, file: string, sessionDir?: string): string[] {
  const flags = ["--offline", "-ns", "--no-skills", "-np", "--no-prompt-templates", "-nc", "--no-context-files",
    "-nt", "--no-tools", "-nbt", "--no-builtin-tools", "--no-mcp", "--no-themes"];
  const args = [...workspaceLauncher(process.execPath, process.argv[1], Boolean(process.versions.bun)),
    "--agent-dir", agentDir, ...flags.filter(f => process.argv.includes(f))];
  for (const [index, flag] of process.argv.entries()) {
    if (["--tools", "-t", "--exclude-tools", "-xt"].includes(flag)) {
      const value = process.argv[index + 1];
      if (!value || value.startsWith("--")) throw new Error("Check CLI tool restrictions before resuming.");
      args.push(flag, value);
    }
  }
  if (process.argv.includes("-ne") || process.argv.includes("--no-extensions")) args.push("-ne", "-e", join(import.meta.dirname, "index.ts"));
  if (sessionDir) args.push("--session-dir", sessionDir);
  return [...args, "--session", file];
}

export async function parallelWorkspace(options: {
  run: RunTmux; registry: string; agentDir: string; sessionDir?: string; source: string;
  row: SessionRow; view: PanelView; signal: AbortSignal;
}): Promise<void> {
  const { source, run, row, registry, signal } = options;
  signal.throwIfAborted();
  const client = currentClient(source, run);
  verifyRoute(source, source, client, run);
  const name = "pi-" + randomUUID().slice(0, 12);
  const [width, height] = run(["display-message", "-p", "-t", source, "#{window_width} #{window_height}"]).trim().split(" ");
  const [pane, pidText] = run(["new-session", "-d", "-P", "-F", "#{pane_id} #{pane_pid}", "-s", name,
    "-x", width!, "-y", height!, "-c", row.cwd,
    ...(process.env.PATH ? ["-e", "PATH=" + process.env.PATH] : []), ...launchArgs(options.agentDir, row.sessionFile!, options.sessionDir),
    ";", "set-option", "-w", "-t", name + ":", "remain-on-exit", "on"])
    .trim().split(" ");
  if (!pane || !/^%\d+$/.test(pane) || !/^\d+$/.test(pidText ?? "")) throw new Error("Cannot identify new workspace.");
  const pid = Number(pidText);
  // The marker belongs to this pane, not the shell environment or its descendants.
  run(["set-option", "-p", "-t", pane, "@pi_panel_return", source, ";",
    "set-option", "-p", "-t", pane, "@pi_panel_pending", fileKey(row.sessionFile!), ";",
    "set-option", "-t", pane, "detach-on-destroy", "off"]);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const [observedPid, dead, status] = run(["display-message", "-p", "-t", pane,
      "#{pane_pid}:#{pane_dead}:#{pane_dead_status}"]).trim().split(":");
    if (observedPid !== String(pid) || dead !== "0") {
      const exit = /^\d+$/.test(status ?? "") ? " (exit " + status + ")" : "";
      throw new Error("Workspace " + name + " failed to start" + exit + ". Original session unchanged.");
    }
    const record = readRecord(registry, pid);
    if (record?.exitControl && record.pane === pane && record.sessionFile === row.sessionFile) {
      if (row.sessionId && record.sessionId && row.sessionId !== record.sessionId) {
        throw new Error("Workspace " + name + " session changed during startup. Original session unchanged.");
      }
      try {
        await presentWorkspace(source, client, record, options.view, run, signal);
      } catch (error) {
        if (signal.aborted) throw error;
        throw new Error("Workspace " + name + ". " + (error instanceof Error ? error.message : String(error)), { cause: error });
      }
      return;
    }
    await pause(120, undefined, { signal });
  }
  // A project trust prompt may be awaiting the user. Never kill an unverified process.
  throw new Error("Not ready. Inspect tmux session " + name + ".");
}

export async function presentWorkspace(source: string, client: string, record: RegistryRecord, view: PanelView,
  run: RunTmux, signal: AbortSignal): Promise<void> {
  const { pane, exitControl, pid, sessionFile } = record;
  if (!pane || !exitControl) throw new Error("Reload the target Pi before switching.");
  const { server, root } = verifyRoute(source, pane, client, run);
  await requestPresent(exitControl, { pid, sessionFile }, { ...view, server, pane });
  signal.throwIfAborted();
  focusTmuxPane(source, pane, client, run, target => {
    // A respawn keeps its pane id. An ordinary Pi may be a child of a shell.
    if (target.server !== server || target.root !== root) throw new Error("The target tmux pane changed.");
    // Also finish a launch that became ready after the original wait timed out.
    if (target.pending && root === String(pid)) {
      run(["set-option", "-wu", "-t", pane, "remain-on-exit", ";",
        "set-option", "-pu", "-t", pane, "@pi_panel_pending"]);
    }
  });
}

/** A timed-out launch may be waiting for project trust. Do not start another copy. */
export function checkPendingLaunch(file: string, run: RunTmux): void {
  const panes = run(["list-panes", "-a", "-F", "#{@pi_panel_pending}|#{session_id}|#{pane_dead}"])
    .split("\n").map(line => line.split("|"));
  const key = fileKey(file);
  const pending = panes.find(([opening, , dead]) => opening === key && dead === "0");
  if (pending) throw new Error("Already starting in tmux session " + pending[1] + ".");
}

/** Normal quit returns only the client still looking at the managed root. */
export function returnToSource(pane: string, run: RunTmux): void {
  const [pid, source] = run(["display-message", "-p", "-t", pane, "#{pane_pid}|#{@pi_panel_return}"]).trim().split("|");
  if (pid !== String(process.pid) || !source || !/^%\d+$/.test(source)) return;
  focusTmuxPane(pane, source, currentClient(pane, run), run);
}
