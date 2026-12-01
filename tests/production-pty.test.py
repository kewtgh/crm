"""Linux PTY regression using the existing Docker endpoint and a local fixture image."""
import errno
import os
import pathlib
import pty
import select
import shlex
import signal
import subprocess
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
LIB = shlex.quote(str(ROOT / "deploy/libexec/production-release.sh"))
IMAGE = shlex.quote(sys.argv[1])
RUN = f"docker run --rm --pull never --network none {{flags}} --entrypoint sh {IMAGE}"


def members(pid):
    try:
        return [int(n) for n in pathlib.Path(f"/proc/{pid}/task/{pid}/children").read_text().split()]
    except FileNotFoundError:
        return []


def stat(pid):
    try:
        return pathlib.Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
    except FileNotFoundError:
        return None


def run(command, *, reproduce=False, interrupt=None):
    with tempfile.TemporaryDirectory() as tmp:
        lock = shlex.quote(tmp + "/lock")
        pid, fd = pty.fork()
        if pid == 0:
            os.execlp("bash", "bash", "-c",
                      f"exec 7<>{lock}; flock -n 7; "
                      f"clean_env=(env); docker_env=(); docker() {{ return 88; }}; "
                      f"source {LIB}; {command}; rc=$?; exit $rc")
        output = bytearray()
        reaped = False
        observed = False
        child = None
        stop_injected = False
        try:
            deadline = time.monotonic() + 55
            while time.monotonic() < deadline:
                for candidate in members(pid):
                    info = stat(candidate)
                    if not info:
                        continue
                    if reproduce and not stop_injected and info[2] == str(candidate) and members(candidate):
                        # Exercise the observed stopped-monitor state even on clients that
                        # do not spontaneously stop when attaching to this fixture's PTY.
                        os.kill(candidate, signal.SIGTSTP)
                        stop_injected = True
                    if info[0] == "T" and info[2] != info[5]:
                        assert reproduce, f"Unexpected terminal job stop: {info[:6]}"
                        child = candidate
                        if any((stat(descendant) or [""])[0] == "Z" for descendant in members(candidate)):
                            print(f"OLD T/Z: timeout PID={candidate} PGID={info[2]} TPGID={info[5]}", flush=True)
                            observed = True
                            break
                if observed:
                    break
                if select.select([fd], [], [], .1)[0]:
                    try:
                        output.extend(os.read(fd, 8192))
                    except OSError as exc:
                        if exc.errno != errno.EIO:
                            raise
                if interrupt and b"ENTERED" in output:
                    competing = subprocess.run(["flock", "-n", lock, "true"], timeout=3)
                    assert competing.returncode != 0, "Concurrent invocation acquired a held lock"
                    if interrupt == "INT":
                        os.write(fd, b"\x03")
                    elif interrupt == "TERM":
                        os.killpg(pid, signal.SIGTERM)
                    else:
                        os.close(fd)
                        fd = -1
                        break
                    interrupt = None
                got, status = os.waitpid(pid, os.WNOHANG)
                if got:
                    reaped = True
                    assert not reproduce, f"Old invocation did not reproduce: {output!r}"
                    return os.waitstatus_to_exitcode(status), bytes(output)
            if observed:
                return None, bytes(output)
            if fd == -1:
                deadline = time.monotonic() + 15
                while time.monotonic() < deadline:
                    got, status = os.waitpid(pid, os.WNOHANG)
                    if got:
                        reaped = True
                        return os.waitstatus_to_exitcode(status), bytes(output)
                    time.sleep(.1)
            raise AssertionError(f"PTY run failed to terminate: {output!r}")
        finally:
            if child:
                os.killpg(child, signal.SIGKILL)
            if not reaped:
                try:
                    os.killpg(pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                os.waitpid(pid, 0)
            if fd != -1:
                os.close(fd)
            subprocess.run(["flock", "-n", lock, "true"], check=True, timeout=3)


if os.getenv("CRM_REPRODUCE_OLD_PTY") == "1":
    run(f"timeout 10s {RUN.format(flags='-i')} -c 'sleep 4; echo schema'", reproduce=True)

status, data = run(f"{RUN.format(flags='')} -c 'echo schema' </dev/null")
assert status == 0 and b"schema" in data, (status, data)
status, data = run(f"printf 'pipe-data' | {RUN.format(flags='-i')} -c 'cat'")
assert status == 0 and b"pipe-data" in data, (status, data)
assert run("release_command .25s bash -c 'sleep 40' </dev/null")[0] == 124
for kind in ("INT", "TERM", "HUP"):
    result, output = run("release_command 40s bash -c 'echo ENTERED; sleep 35' </dev/null", interrupt=kind)
    assert result != 0, (kind, result, output)
print("PASS real PTY, Docker stdin modes, timeout, INT/TERM/HUP, lock release")
