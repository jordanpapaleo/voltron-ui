#!/bin/sh
# Stand-in for a broken `codex`: closes its stdin at once (so Forge's first
# write fails) but keeps running.
exec 0<&-
sleep 5
