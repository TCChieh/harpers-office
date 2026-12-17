#!/usr/bin/env bash
# Harper's Office — waits for a session's background shells to end.
# Started by office-hook.sh when Claude has finished replying but shells are still running. A shell can end without
# waking Claude (no hook fires), which used to leave the partner "working" for hours.
# Usage: office-watch.sh <session id> <update time of the session row when it was started>
# Exits as soon as the session does anything else; any doubt leaves the status alone.
SID="$1"; UPD="$2"
OFFICE_DIR="${LETS_OFFICE_DIR:-$HOME/.claude/lets-office}"
SESSIONS="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/sessions"
EVERY="${LETS_OFFICE_WATCH_SECONDS:-30}"
TAB=$'\t'
[ -n "$SID" ] && [ -n "$UPD" ] || exit 0

# Claude Code keeps sessions/<pid>.json for every live session
PID=""
for f in "$SESSIONS"/*.json; do
  [ -f "$f" ] || continue
  IFS= read -r -d '' j < "$f"
  case "$j" in *"\"sessionId\":\"$SID\""*) PID="${f##*/}"; PID="${PID%.json}" ;; esac
done
case "$PID" in ''|*[!0-9]*) exit 0 ;; esac

shells() {   # prints how many shells Claude Code is running; fails if that can't be told
  case "${OSTYPE:-}" in
    msys*|cygwin*|win*)
      powershell.exe -NoProfile -NonInteractive -Command "try { @(Get-CimInstance Win32_Process -Filter 'ParentProcessId=$PID' -ErrorAction Stop | Where-Object { \$_.Name -match '^(bash|sh|zsh|pwsh|powershell|cmd)\.exe\$' }).Count } catch { exit 1 }" | tr -d '\r' ;;
    *) ps -A -o ppid= -o comm= | awk -v p="$PID" '$1 == p { c = $2; sub(/.*\//, "", c); sub(/^-/, "", c); if (c ~ /^(bash|sh|zsh|dash|fish|pwsh)$/) n++ } END { print n + 0 }' ;;
  esac
}

end=$((SECONDS + 43200)); quiet=0
while [ "$SECONDS" -lt "$end" ]; do
  sleep "$EVERY"
  same=0
  while IFS="$TAB" read -r id _ st _ _ upd _; do
    [ "$id" = "$SID" ] && [ "$st" = "working" ] && [ "$upd" = "$UPD" ] && same=1
  done < "$OFFICE_DIR/state.tsv"
  [ "$same" = 1 ] || exit 0
  n="$(shells)" || continue
  case "$n" in 0) quiet=$((quiet+1)) ;; *) quiet=0 ;; esac
  if [ "$quiet" -ge 2 ]; then   # twice in a row, so a notification that is about to wake Claude goes first
    printf '{"hook_event_name":"BackgroundDone","session_id":"%s","expect":"%s"}' "$SID" "$UPD" | CLAUDE_PROJECT_DIR= bash "${BASH_SOURCE[0]%/*}/office-hook.sh"
    exit 0
  fi
done
