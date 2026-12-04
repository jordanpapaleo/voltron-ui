#!/bin/sh
# Stand-in for `claude` in supervisor tests. Records its args, then for every
# stdin line: user message → replay $FAKE_FIXTURE (FAKE_MODE=replay), start a
# step that never ends (hang), crash (crash), or replay the first message and
# hang on the next (first-then-hang); control_request → end the turn as
# interrupted. In hang modes it also starts a background child (like a dev
# server) and writes its pid to $FAKE_BGPID. resume-missing: a --resume of
# any session fails at once the way Claude Code does when the session is gone.
# finish-on-eof: like hang, but ends the turn when its stdin closes.
echo "$*" >> "$FAKE_ARGS"
if [ "$FAKE_MODE" = "resume-missing" ]; then
  case " $* " in
    *" --resume "*)
      echo "No conversation found with session ID: gone-session" >&2
      exit 1
      ;;
  esac
fi
if [ -n "$FAKE_ENV" ]; then
  echo "BASE=${ANTHROPIC_BASE_URL-unset} KEY=${ANTHROPIC_API_KEY-unset} TOKEN=${ANTHROPIC_AUTH_TOKEN-unset}" >> "$FAKE_ENV"
fi
n=0
while IFS= read -r line; do
  case "$line" in
    *'"control_request"'*)
      echo '{"type":"control_response","response":{"subtype":"success","request_id":"r"}}'
      echo '{"type":"result","subtype":"error_during_execution","is_error":true,"usage":{},"modelUsage":{},"total_cost_usd":0}'
      ;;
    *'"type":"user"'*|*'"type": "user"'*)
      n=$((n + 1))
      printf '%s\n' "$line" >> "$FAKE_STDIN"
      mode="$FAKE_MODE"
      # steer: the first message starts a turn that waits; the second is
      # echoed mid-turn (a steer) and the one turn then ends.
      if [ "$mode" = "steer" ]; then
        if [ "$n" -eq 1 ]; then
          echo '{"type":"user","isReplay":true,"parent_tool_use_id":null,"message":{"role":"user","content":[{"type":"text","text":"one"}]}}'
          echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t7","name":"Bash","input":{"command":"sleep 1"}}]}}'
        else
          echo '{"type":"user","isReplay":true,"parent_tool_use_id":null,"message":{"role":"user","content":[{"type":"text","text":"two"}]}}'
          echo '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t7","content":"ok"}]}}'
          echo '{"type":"result","subtype":"success","is_error":false,"result":"done","usage":{},"modelUsage":{},"total_cost_usd":0}'
        fi
        continue
      fi
      # finish-on-eof: hang, but end the turn when stdin closes.
      if [ "$mode" = "finish-on-eof" ]; then mode=hang; fi
      if [ "$mode" = "first-then-hang" ]; then
        if [ "$n" -eq 1 ]; then mode=replay; else mode=hang; fi
      fi
      case "$mode" in
        crash)
          echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t9","name":"Bash","input":{"command":"make"}}]}}'
          echo "fatal: something broke" >&2
          exit 1
          ;;
        hang)
          if [ -n "$FAKE_BGPID" ]; then sleep 300 & echo $! > "$FAKE_BGPID"; fi
          echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t8","name":"Bash","input":{"command":"sleep 100"}}]}}'
          ;;
        *) cat "$FAKE_FIXTURE" ;;
      esac
      ;;
  esac
done
if [ "$FAKE_MODE" = "finish-on-eof" ]; then
  echo '{"type":"result","subtype":"success","is_error":false,"result":"done","usage":{},"modelUsage":{},"total_cost_usd":0}'
fi
