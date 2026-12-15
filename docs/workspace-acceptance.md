# Workspace acceptance

Run `npm ci` and `npm run test:acceptance` with Pi, tmux and Python 3 on PATH. Use `npm run test:acceptance -- core` or `-- ui` to run one layer. The test runner reports versions; the real-terminal tests need tmux 3.3 or later. All provider calls use loopback fixtures, with disposable agent directories and tmux servers. `npm run test:package-install` is a separate, network-enabled clean package install and offline reinstall check.

| Flow | Checks |
| --- | --- |
| Main, Sessions, Side, Agents | Up/down and history, text entry, key release/repeat, paste, mouse focus and drag, narrow/wide reflow, drafts, confirm dialogs, closing/reopening without stale focus |
| Sessions | Search and invalid patterns, rename, move between independent live panes, in-place and parallel Closed resume, preserve drafts and active workers, stale launcher, safe exit/reload |
| Agents and Side | Concurrent streams, hidden completion, results delivered once, stop/steer/resume, questions and cancellations, stale results, branch/reset and original-session isolation |
| Workflow | Journal/recovery, retry and caching, parallel/nested execution, review gates and timeouts, worktree/cleanup paths; kernel-dependent verification is a separate Linux test target |
| Package | Tarball install, offline reinstall, official Pi startup |

## Input latency with long histories

`npm run benchmark:latency -- --mode fullscreen` (or `--mode regular`) measures from a key sequence written to a real Pi PTY until the text appears in its output. It inserts synthetic conversation history into the production conversation renderer, with Sessions docked. The benchmark does not time provider/network response, physical keyboard input, SSH latency or screen drawing by the terminal emulator. Hardware, terminal mode, and fixture must match when comparing versions. The automated regression test counts work rather than failing on arbitrary machine-dependent timing thresholds.

Initial A/B, Mac M4 Pro, Pi 1.10.0, 24 measured samples per case after warmup, 3,000 messages:

| Mode | Previous p50 / p95 | Cached layout p50 / p95 |
| --- | ---: | ---: |
| Fullscreen | 75.7 / 88.1 ms | 2.6 / 9.5 ms |
| Regular | 38.7 / 44.4 ms | 2.5 / 9.0 ms |

The old implementation formatted the unchanged transcript on every redraw. The new implementation keeps the wrapped prefix, reformats only changed content, and releases that layout when the pane switches conversations or closes. Changing the width or theme triggers a new layout; scrolling and draft behavior are preserved.

## Verified in this pass

- macOS ARM64, Pi 1.10.0, tmux 3.8: 597 unit assertions passed (6 skipped by the default suite); the separately enabled live exit check, RPC integration, clean package install and both TUI modes passed.
- Linux ARM64, Pi 1.10.0 standalone, tmux 3.3a: both TUI modes, concurrent worker flows, live and Closed-session switches, and the focused Linux exit regression passed. The full Linux workflow sandbox suite was **not certified**: the standard container denied the user namespace required by bubblewrap. This is distinct from the UI test result.
- Not covered: a real remote provider round trip, physical keyboard input on Windows, and the user's own terminal and SSH path.

## First paint with long history

`npm run benchmark:latency -- --history 0 3000 --cold-samples 15` also times Enter on the synthetic open command to the first resulting terminal frame. This includes dispatch and building the synthetic fixture, not reading real history from disk. On Mac ARM64 with Pi 1.10.0, 3,000 messages, previous release versus lazy viewport:

| Mode | Previous first-frame p50 / p95 | Lazy viewport p50 / p95 |
| --- | ---: | ---: |
| Fullscreen | 51.3 / 52.9 ms | 21.1 / 21.7 ms |
| Regular | 52.2 / 53.4 ms | 20.1 / 21.8 ms |

Initial paint formats only newly visible message blocks. Paging formats the newly encountered blocks, changing width rewraps the viewport, and a reader scrolled back stays anchored while new output arrives. A long individual Markdown message still has to be formatted as a whole.

A separate narrowly scoped input comparison on the same Mac used an empty composer, a 160×36 PTY, the same short key sequences, and 24 measured samples (no prompt was submitted). Pi 1.10.0 with Sessions docked measured 3.3 / 4.6 ms p50 / p95; Codex CLI 0.178.0-alpha.5 with a temporary loopback provider measured 24.9 / 26.3 ms. This is a local typing-echo comparison, not a comparison of session restore, model response, SSH, Desktop, or overall workflow speed.


## Interaction regressions

The tmux checks now reorder a visible Sessions row between mouse-down and mouse-up and assert that the client stays put. They also click a waiting agent and assert that its confirmation is still pending, with Deny selected, until an explicit Enter. The focused panel tests cover replaced questions and same-name worker launches: drafts belong to the saved conversation, not the display name.

### Five-pass interaction sweep

| Pass | What to verify |
| --- | --- |
| 1. Keyboard and editor ownership | Main history arrows, `Ctrl+/` round trips, native dialogs and paste routing; closing a pane restores the current editor. |
| 2. Mouse and sidebar navigation | Painted row identity survives reordering, two drafts survive narrow/wide reflow, and dragging never opens a different session. |
| 3. Agent questions | Main status, Agents click and keyboard open the same confirmation. A long prompt can be scrolled; Enter reveals offscreen choices before it can answer. |
| 4. Concurrent sessions | Resume from Sessions with two workers still running, preserve the original workspace, and interrupt only the requested Main or worker. |
| 5. Transcript responsiveness | With 3,000 synthetic messages, resize while reading the oldest page. The regression counts wraps, rather than relying on a timer: only the viewport and the tail may be formatted. The footer indicates more content without counting every wrapped row. |

### Additional regression cases

- Open an unmounted Sessions list via Enter. Verify Main receives text, the list shows its unfocused hint and an existing Side draft stays unchanged. An unfocused rename must keep its draft without drawing a second cursor.
- Refresh an empty list or reload a running target between paint and input. Old clicks and row shortcuts must not transfer to another instance. An unsaved title blocks remote exit.
- Exercise a question during a pending steer, expiry during editing, and a delayed failure after replacement. A burst of keys must never stop the replacement worker, clear a hidden draft or submit restored text before repaint. Verify that a long option keeps its marker in a short pane and its full text is scrollable.
- Resize while reading a wrapped message. Roll 500 visible entries forward through identical tool calls. Check that live and saved output use matching positions, including after resume. If the pinned entry drops out, show the first available entry after the gap. Restore the pinned position on completion unless the reader has scrolled elsewhere.
- Replace a conversation at the same path during a control request. Verify that presentation, interruption and exit reject a changed session ID. A replacement file created during shutdown must survive cleanup.
- Simulate cancellation, a client leaving the source pane, a replaced tmux pane and a changed server. Preserve launch diagnostics on a failed handshake or switch and clear the pending marker only after a successful switch.

Use the complete acceptance command for the sweep. The UI layer runs through real Pi in both regular and fullscreen tmux; focused tests also model stale history updates and editor ownership directly.
