/** A pane id is unique only within its tmux server. Never guess among clients. */
export type RunTmux = (args: string[]) => string;

export function currentClient(source: string, run: RunTmux): string {
  const clients = run(["list-clients", "-F", "#{pane_id}|#{client_pid}|#{client_name}"])
    .trim().split("\n").filter(line => line.startsWith(source + "|"));
  if (clients.length !== 1 || !/^%\d+\|[1-9]\d*\|.+$/.test(clients[0]!)) {
    throw new Error("Need exactly one attached client viewing this Pi pane.");
  }
  return clients[0]!;
}

interface PaneTarget { server: string; root: string; pending?: string }

export function verifyRoute(source: string, pane: string, client: string, run: RunTmux): PaneTarget {
  if (!/^%\d+$/.test(pane) || currentClient(source, run) !== client) throw new Error("The active tmux client changed.");
  const inspect = (id: string) => {
    const [session, attached, linked, grouped, dead, server, actual, root, pending] = run(["display-message", "-p", "-t", id,
      "#{session_id}|#{session_attached}|#{window_linked}|#{session_grouped}|#{pane_dead}|#{pid}|#{pane_id}|#{pane_pid}|#{@pi_panel_pending}"])
      .trim().split("|");
    if (!session || actual !== id || !server || !root || linked !== "0" || grouped !== "0" || dead !== "0") {
      throw new Error("Shared, linked or unavailable tmux workspace. Switch manually.");
    }
    return { session, attached, server, root, pending };
  };
  const from = inspect(source);
  const to = source === pane ? from : inspect(pane);
  if (from.server !== to.server || from.attached !== "1" || to.attached !== (from.session === to.session ? "1" : "0")) {
    throw new Error("Shared, linked or unavailable tmux workspace. Switch manually.");
  }
  return to;
}

export function focusTmuxPane(source: string, pane: string, client: string, run: RunTmux,
  beforeSwitch?: (target: PaneTarget) => void): void {
  const target = verifyRoute(source, pane, client, run);
  beforeSwitch?.(target);
  // A pane target selects the session, window and pane in one tmux command.
  run(["switch-client", "-E", "-c", client.split("|").slice(2).join("|"), "-t", pane]);
}
