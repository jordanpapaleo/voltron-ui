#!/usr/bin/env python3
"""Stand-in for `codex` in status tests. `app-server` answers initialize,
account/read and model/list per FAKE_ACCOUNT (plus | apikey | none | silent);
`login` exits with FAKE_LOGIN_EXIT."""
import json, os, sys

if sys.argv[1:2] == ["login"]:
    if os.environ.get("FAKE_LOGIN_EXIT") == "wait":
        sys.stderr.write("Starting local login server on http://localhost:1455.\n"
                         "If your browser did not open, navigate to this URL to authenticate:\n\n"
                         "https://auth.openai.com/oauth/authorize?client_id=x&state=y\n")
        sys.stderr.flush()
        import time
        time.sleep(300)
    sys.exit(int(os.environ.get("FAKE_LOGIN_EXIT", "0")))
account = os.environ.get("FAKE_ACCOUNT", "plus")
for line in sys.stdin:
    if account == "silent":
        continue
    msg = json.loads(line)
    m, rid = msg.get("method"), msg.get("id")
    def out(result):
        sys.stdout.write(json.dumps({"id": rid, "result": result}) + "\n"); sys.stdout.flush()
    if m == "initialize":
        out({"userAgent": "forge/0.169.0 (Mac OS; arm64)"})
    elif m == "account/read":
        acct = {"plus": {"type": "chatgpt", "email": "someone@example.com", "planType": "plus"},
                "apikey": {"type": "apiKey"}, "none": None}[account]
        out({"account": acct, "requiresOpenaiAuth": True})
    elif m == "model/list":
        out({"data": [
            {"id": "gpt-6.2-sol", "displayName": "GPT-6.2-Sol", "isDefault": True, "hidden": False},
            {"id": "gpt-6.2-astra", "displayName": "GPT-6.2-Astra", "isDefault": False, "hidden": False},
            {"id": "gpt-old", "displayName": "Old", "isDefault": False, "hidden": True}]})
