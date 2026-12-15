"""Offline key-to-terminal-output benchmark through a real Pi PTY (macOS/Linux)."""
import argparse
import fcntl
import json
import math
import os
from pathlib import Path
import pty
import select
import signal
import struct
import tempfile
import termios
import time


def measure(pi, mode, counts, samples, use_workspace, cold_samples):
    root = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory(prefix="pi-ui-latency-") as directory:
        home = Path(directory)
        pid, fd = pty.fork()
        if pid == 0:
            # No real agent configuration, provider, plugin or history.
            env = {k: v for k, v in os.environ.items() if k in ("PATH", "LANG", "SHELL")}
            env["PATH"] = os.pathsep.join(x for x in env.get("PATH", "").split(os.pathsep)
                                         if not x.endswith("/node_modules/.bin"))
            env.update(HOME=directory, PI_CODING_AGENT_DIR=str(home / "agent"),
                       TERM="xterm-256color", PI_OFFLINE="1")
            os.chdir(directory)
            args = [pi, "--offline", "-ne", "-np", "-ns", "-nc", "--no-mcp", "--no-session",
                    "--tui-mode", mode, "-e", str(root / "scripts/workspace/latency-fixture.ts")]
            if use_workspace:
                args += ["-e", str(root / "extension/index.ts")]
            os.execvpe(pi, args, env)
        def receive(seconds, token=None):
            end = time.perf_counter() + seconds
            received = bytearray()
            while select.select([fd], [], [], max(0, end - time.perf_counter()))[0] and end > time.perf_counter():
                try:
                    received.extend(os.read(fd, 65536))
                except OSError:
                    break
                if token and token in received:
                    return time.perf_counter()
            if token:
                raise RuntimeError(f"Did not observe {token!r}: {bytes(received[-1500:])!r}")
        try:
            fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 36, 160, 0, 0))
            receive(8, b"Pi can explain")
            receive(.13)
            if use_workspace:
                os.write(fd, b"\x1b[D")
                receive(5, b"Sessions")
                os.write(fd, b"\x1b[C")
                receive(.15)
            results = []
            for count in counts:
                os.write(fd, f"/qa-viewport {count}\r".encode())
                receive(8, f"QA viewport ready {count}".encode())
                receive(.15)
                durations = []
                for i in range(samples + 5):
                    token = f"qaKey{i:04}".encode()
                    os.write(fd, b"\x15")  # native clear-to-line-start
                    receive(.028)
                    start = time.perf_counter()
                    os.write(fd, token)
                    elapsed = (receive(4, token) - start) * 1000
                    if i >= 5:
                        durations.append(elapsed)
                os.write(fd, b"\x15")
                receive(.12)
                durations.sort()
                quantile = lambda q: round(durations[math.ceil(q * len(durations)) - 1], 2)
                metric = {"mode": mode, "workspace": use_workspace, "history": count,
                          "n": samples, "p50_ms": quantile(.5), "p95_ms": quantile(.95),
                          "max_ms": quantile(1)}
                if cold_samples:
                    cold = []
                    for i in range(cold_samples + 2):
                        os.write(fd, f"/qa-viewport {count} {i}".encode())
                        receive(.05)
                        start = time.perf_counter()
                        os.write(fd, b"\r")
                        elapsed = (receive(8, f"QA viewport ready {count}:{i}".encode()) - start) * 1000
                        if i >= 2:
                            cold.append(elapsed)
                        receive(.03)
                    durations = sorted(cold)
                    metric.update(cold_n=cold_samples, cold_p50_ms=quantile(.5), cold_p95_ms=quantile(.95))
                results.append(metric)
            return results
        finally:
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            os.waitpid(pid, 0)
            os.close(fd)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pi", default="pi")
    parser.add_argument("--mode", choices=("fullscreen", "regular"), default="fullscreen")
    parser.add_argument("--samples", type=int, default=35)
    parser.add_argument("--history", type=int, nargs="+", default=[0, 250, 1500, 3000])
    parser.add_argument("--cold-samples", type=int, default=0, help="Also time submit to first frame for a new viewport")
    parser.add_argument("--stock", action="store_true", help="Skip the workspace extension")
    args = parser.parse_args()
    if args.samples < 1 or args.cold_samples < 0:
        parser.error("--samples must be positive")
    print(json.dumps(measure(args.pi, args.mode, args.history, args.samples, not args.stock, args.cold_samples), indent=2))
