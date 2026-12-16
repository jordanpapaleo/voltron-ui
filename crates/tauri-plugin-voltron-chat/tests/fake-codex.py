#!/usr/bin/env python3
"""Stand-in for `codex app-server` in supervisor tests.

Answers initialize / thread/start / thread/resume / turn/start / turn/interrupt.
FAKE_MODE: replay (replay $FAKE_CODEX_FIXTURE's turn), hang (start a step that
never ends), crash (exit mid-turn), resume-missing (thread/resume fails),
resume-error-once (the first thread/resume fails with a transport error),
slow-start (never answers thread/start), exit-at-once (exits before reading).
Logs its args to $FAKE_ARGS and every stdin line to $FAKE_STDIN."""
import json, os, sys

def out(obj):
    sys.stdout.write((obj if isinstance(obj, str) else json.dumps(obj)) + "\n")
    sys.stdout.flush()

with open(os.environ["FAKE_ARGS"], "a") as f:
    f.write(" ".join(sys.argv[1:]) + "\n")
if os.environ.get("FAKE_ENV"):
    with open(os.environ["FAKE_ENV"], "a") as f:
        f.write("BASE=%s KEY=%s PROVIDER_KEY=%s\n" % (os.environ.get("ANTHROPIC_BASE_URL", "unset"), os.environ.get("ANTHROPIC_API_KEY", "unset"), os.environ.get("FORGE_PROVIDER_API_KEY", "unset")))
mode = os.environ.get("FAKE_MODE", "replay")
if mode == "exit-at-once":
    sys.stderr.write("error: unrecognized subcommand 'app-server'\n")
    sys.exit(2)
turns = 0
for line in sys.stdin:
    with open(os.environ["FAKE_STDIN"], "a") as f:
        f.write(line)
    msg = json.loads(line)
    method, rid, params = msg.get("method"), msg.get("id"), msg.get("params") or {}
    if method == "initialize":
        out({"id": rid, "result": {"userAgent": "codex_cli_rs/0.169.0 (fake)"}})
    elif method == "thread/start" and mode == "slow-start":
        continue  # never answers: Codex stuck starting up
    elif method == "thread/start":
        out({"id": rid, "result": {"thread": {"id": "thread-fake-1"}, "model": "gpt-fake"}})
    elif method == "thread/resume":
        marker = os.environ["FAKE_STDIN"] + ".resume-failed"
        if mode == "resume-missing":
            out({"id": rid, "error": {"code": -32600, "message": "thread not found"}})
        elif mode == "resume-error-once" and not os.path.exists(marker):
            open(marker, "w").close()
            out({"id": rid, "error": {"code": -32603, "message": "stream disconnected before completion"}})
        else:
            out({"id": rid, "result": {"thread": {"id": params["threadId"]}, "model": "gpt-fake"}})
    elif method == "turn/start":
        turns += 1
        out({"id": rid, "result": {"turn": {"id": f"turn-{turns}"}}})
        if mode in ("hang", "crash"):
            if os.environ.get("FAKE_BGPID"):
                import subprocess
                bg = subprocess.Popen(["sleep", "300"])
                open(os.environ["FAKE_BGPID"], "w").write(str(bg.pid))
            out({"method": "turn/started", "params": {"turn": {"id": f"turn-{turns}"}}})
            out({"method": "item/started", "params": {"item": {"type": "commandExecution", "id": "c1", "command": "/bin/zsh -lc 'make'", "status": "inProgress"}}})
            if mode == "crash":
                sys.stderr.write("fatal: something broke\n")
                sys.stderr.flush()
                sys.exit(1)
            continue
        lines = [l for l in open(os.environ["FAKE_CODEX_FIXTURE"]) if not l.startswith(">> ")]
        start = next(i for i, l in enumerate(lines) if '"turn/started"' in l)
        for l in lines[start:]:
            out(l.rstrip("\n"))
            if '"turn/completed"' in l:
                break
    elif method == "turn/interrupt":
        out({"id": rid, "result": {}})
        out({"method": "turn/completed", "params": {"turn": {"id": params.get("turnId"), "status": "interrupted"}}})
