#!/usr/bin/env bash
# All model calls in this matrix use disposable loopback fixtures.
set -euo pipefail
cd "$(dirname "$0")/../.."
suite=${1:-all}
case "$suite" in all|core|ui) ;; *) echo "Usage: $0 [all|core|ui]" >&2; exit 2 ;; esac

# npm prepends the dev fixture's Pi to PATH. Exercise the user-installed Pi.
export PATH
PATH=$(python3 -c 'import os; print(os.pathsep.join(x for x in os.environ["PATH"].split(os.pathsep) if not x.endswith("/node_modules/.bin")))')
export PI_TEST_PI=${PI_TEST_PI:-$(command -v pi)}
PATH="$(dirname "$PI_TEST_PI"):$PATH"
printf 'Runtime: platform=%s Node=%s Pi=%s tmux=%s\n' "$(uname -sm)" "$(node -v)" "$("$PI_TEST_PI" --version)" "$(tmux -V)"

failed=0
run() {
  printf '\n== %s ==\n' "$*"
  if "$@"; then return 0; fi
  printf 'FAILED: %s\n' "$*" >&2
  failed=1
}
if [[ $suite != ui ]]; then
  run npm run typecheck
  run npm test
  run npm run test:integration
  run env PI_PANEL_EXIT_LIVE=1 node --test test/exit-live.test.ts
fi
if [[ $suite != core ]]; then
  for mode in fullscreen regular; do
    run python3 scripts/workspace/check.py "$mode"
    run python3 scripts/workspace/live-order.py "$mode"
    run python3 scripts/workspace/check.py "$mode" busy-resume
    # Disappearing Node entry point applies to a JS CLI, not an embedded binary.
    if head -c 2 "$PI_TEST_PI" | grep -q '^#!'; then
      run python3 scripts/workspace/check.py "$mode" stale-launcher
    fi
  done
fi
exit "$failed"
