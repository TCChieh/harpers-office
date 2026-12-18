#!/usr/bin/env bash
# Harper's Office — session presence hook.
# Called by Claude Code command hooks. Reads the hook JSON on stdin and writes
# ~/.claude/lets-office/roster.js. Stores ONLY: session id, project folder
# name, status, process id, start/update time, when the current stretch of work
# began and how long the last one took, the optional lab pin from
# <project>/.claude/office-lab, and for subagents their id, type and status.
# Never stores prompt content.
#
# Written almost entirely with bash built-ins: on Windows (Git Bash) every
# external program costs ~0.1 s, and hooks run on every tool call.
# Must stay silent on stdout (SessionStart/UserPromptSubmit stdout is fed to Claude).

exec 1>/dev/null 2>/dev/null
OFFICE_DIR="${LETS_OFFICE_DIR:-$HOME/.claude/lets-office}"
[ -n "${LETS_OFFICE_DEBUG:-}" ] && exec 2>>"$OFFICE_DIR/hook.log" && set -x
STATE="$OFFICE_DIR/state.tsv"
SUBS="$OFFICE_DIR/subs.tsv"
ROSTER="$OFFICE_DIR/roster.js"
LOCK="$OFFICE_DIR/.hooklock"   # (v1 used a .lock directory; a different name avoids a stuck leftover)
TAB=$'\t'
[ -d "$OFFICE_DIR" ] || mkdir -p "$OFFICE_DIR" || exit 0

IFS= read -r -d '' INPUT   # whole stdin, no external `cat`

# first (top-level) "key": "string" in the JSON — pure bash regex, no jq/python needed
get() {
  local re="\"$1\"[[:space:]]*:[[:space:]]*\"(([^\"\\\\]|\\\\.)*)\""
  if [[ $INPUT =~ $re ]]; then REPLY="${BASH_REMATCH[1]}"; else REPLY=""; fi
}

get hook_event_name; EVENT="$REPLY"
get session_id;      SID="${REPLY//[^A-Za-z0-9_-]/}"; SID="${SID:0:64}"
[ -n "$EVENT" ] && [ -n "$SID" ] || exit 0

# the project root, not the current cwd: a `cd` into a subfolder must not rename the session or drop its lab pin
get cwd; CWD="${CLAUDE_PROJECT_DIR:-$REPLY}"
CWD="${CWD//\\\"/}"; CWD="${CWD//\\\\//}"; CWD="${CWD//\\//}"    # Windows C:\\Users\\x → C:/Users/x
while [ "${CWD%/}" != "$CWD" ]; do CWD="${CWD%/}"; done
PROJECT="${CWD##*/}"
BADCH=$'\t\r\n"\\<>`$'   # characters never allowed into roster.js (bash 3.2-safe: pattern built from a variable)
PROJECT="${PROJECT//[$BADCH]/}"; PROJECT="${PROJECT:0:48}"

if [ -n "${EPOCHSECONDS:-}" ]; then NOW=$EPOCHSECONDS; else NOW=$(date +%s); fi

# subagent? (tool events inside a subagent carry agent_id / agent_type)
get agent_id;   AID="${REPLY//[^A-Za-z0-9_-]/}"; AID="${AID:0:64}"
get agent_type; ATYPE="${REPLY//[$BADCH]/}"; ATYPE="${ATYPE:0:40}"

# optional per-project lab pin: first line of <project>/.claude/office-lab — a lab key, type, number, room or creature name
# (e.g. "flood", "5", "Drip", "Heat Lab"); the page does the matching
LAB=""
if [ -n "$CWD" ] && [ -f "$CWD/.claude/office-lab" ]; then
  read -r LAB < "$CWD/.claude/office-lab" 2>/dev/null
  LAB="${LAB//[$BADCH]/}"
  while [ "${LAB# }" != "$LAB" ]; do LAB="${LAB# }"; done
  while [ "${LAB% }" != "$LAB" ]; do LAB="${LAB% }"; done
  LAB="${LAB:0:24}"
fi

# ---- the long-lived Claude Code process (only looked up on SessionStart) ----
find_pid() {
  case "${OSTYPE:-}" in msys*|cygwin*|win*) echo 0; return;; esac  # Git Bash can't see Windows process args
  local p="$PPID" i=0 args first
  while [ "$i" -lt 8 ] && [ -n "$p" ] && [ "$p" -gt 1 ] 2>/dev/null; do
    args="$(ps -o args= -p "$p" 2>/dev/null)"
    first="${args%% *}"; first="${first##*/}"
    case "$first" in claude|claude.exe) echo "$p"; return;; esac
    case "$args" in *@anthropic-ai/claude-code*) echo "$p"; return;; esac
    p="$(ps -o ppid= -p "$p" 2>/dev/null)"; p="${p// /}"; i=$((i+1))
  done
  echo 0   # unknown: never prune by pid, only by 12h silence
}

# ---- decide new status (empty = leave unchanged, "remove" = delete) ----
STATUS=""
SUBACT=""   # add | work | touch | remove | clear (all subagents of this session)
if [ -n "$AID" ]; then
  case "$EVENT" in
    SubagentStart)            SUBACT="add" ;;
    SubagentStop)             SUBACT="remove" ;;
    PreToolUse)               SUBACT="work" ;;
    PostToolUse)              SUBACT="touch" ;;   # may arrive after SubagentStop: must never bring a finished helper back
  esac
fi
[ "$EVENT" = "SessionEnd" ] && SUBACT="clear"
if [ -n "$SUBACT" ] && [ "$SUBACT" != "clear" ]; then
  EVENT_FOR_MAIN=""   # a subagent's tool call must not flip the parent's status
else
  EVENT_FOR_MAIN="$EVENT"
fi
# background tasks listed by Stop: BG = how many are still working (monitors only wait, so they don't count), BGSHELL = how many of those are shells,
# BGAGENT = how many can own subagents, BGLOG = "type:status ..." (never descriptions or commands)
BG=0; BGSHELL=0; BGAGENT=0; BGLOG=""; BGKNOWN=0; WATCH=0
count_bg() {
  local re='"background_tasks"[[:space:]]*:[[:space:]]*\[(.*)' rest obj type st
  [[ $INPUT =~ $re ]] || return
  BGKNOWN=1; rest="${BASH_REMATCH[1]}"; rest="${rest%%\"session_crons\"*}"
  # quotes inside string values are escaped, so "id" / "type" / "status" with bare quotes are always real keys
  local key='"(id|type|status)"[[:space:]]*:[[:space:]]*"([^"\\]*)"(.*)'
  type=""; st=""; obj=0
  flush() {
    [ "$obj" = 1 ] || return
    BGLOG+="${type:-?}:${st:-?} "
    case "$st" in completed|failed|killed|stopped|cancelled|canceled|done|error) return ;; esac
    case "$type" in *[Mm]onitor*) return ;; esac   # waits for events, often all session long; Claude Code itself says idle
    BG=$((BG+1))
    case "$type" in shell) BGSHELL=$((BGSHELL+1)) ;; subagent|workflow|teammate) BGAGENT=$((BGAGENT+1)) ;; esac
  }
  while [[ $rest =~ $key ]]; do
    rest="${BASH_REMATCH[3]}"
    case "${BASH_REMATCH[1]}" in
      id)     flush; obj=1; type=""; st="" ;;
      type)   type="${BASH_REMATCH[2]//[!A-Za-z0-9_ -]/}" ;;
      status) st="${BASH_REMATCH[2]//[!A-Za-z0-9_ -]/}" ;;
    esac
  done
  flush
}
case "$EVENT_FOR_MAIN" in
  SessionStart)      get source; [ "$REPLY" = "compact" ] || STATUS="idle" ;;   # compaction happens mid-task
  UserPromptSubmit)  STATUS="working" ;;
  PreToolUse)        get tool_name; [ "$REPLY" = "AskUserQuestion" ] && STATUS="waiting" || STATUS="working" ;;
  PostToolUse)       STATUS="working" ;;
  Notification)
    get notification_type
    case "$REPLY" in
      permission_prompt|elicitation_dialog) STATUS="waiting" ;;
      "") get message; case "$REPLY" in *permission*|*Permission*|*approve*) STATUS="waiting" ;; esac ;;
    esac ;;
  Stop)              # the reply is over, but background shells/agents may still be running (a monitor is not work)
    count_bg
    if [ "$BG" -gt 0 ]; then STATUS="working"; else STATUS="idle"; fi
    # only shells left: they can end without waking Claude, so a watcher checks on them
    [ "$BG" -gt 0 ] && [ "$BG" = "$BGSHELL" ] && WATCH=1
    # nothing running that could own a helper: any helper still listed missed its SubagentStop
    [ "$BGKNOWN" = 1 ] && [ "$BGAGENT" = 0 ] && SUBACT="clear" ;;
  BackgroundDone)    STATUS="idle" ;;   # sent by office-watch.sh, not by Claude Code
  SessionEnd)        STATUS="remove" ;;
esac

# ---- work timer: wstart = when this stretch of work began (0 = not working), last = seconds the previous one took ----
NEWPROMPT=0
if [ "$EVENT_FOR_MAIN" = "UserPromptSubmit" ]; then
  # a finished background task wakes Claude with a <task-notification> prompt: same stretch of work, keep the timer
  re='"prompt"[[:space:]]*:[[:space:]]*"<task-notification>'
  [[ $INPUT =~ $re ]] || NEWPROMPT=1
fi
tick() {   # updates $wstart and $last
  [[ $wstart =~ ^[0-9]+$ ]] || wstart=0
  [[ $last =~ ^[0-9]+$ ]] || last=0
  [ -n "$EVENT_FOR_MAIN" ] || return
  case "$STATUS" in
    working|waiting) if [ "$NEWPROMPT" = 1 ] || [ "$wstart" = 0 ]; then wstart="$NOW"; fi ;;
    idle)
      case "$EVENT" in Stop|BackgroundDone) true ;; *) false ;; esac && [ "$wstart" -gt 0 ] && last=$((NOW - wstart))
      wstart=0 ;;
  esac
}

# ---- sessions that are not really anyone: Claude Code marks them in sessions/<pid>.json ----
# parkedJobId = moved to the background, a new session carries on and this one never sends Stop; spare = pre-started, unused
HIDE=" "
for f in "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/sessions/*.json; do
  [ -f "$f" ] || continue
  IFS= read -r -d '' j < "$f"
  case "$j" in *'"parkedJobId":"'*|*'"spare":true'*) ;; *) continue ;; esac
  re='"sessionId":"([A-Za-z0-9_-]+)"'
  [[ $j =~ $re ]] && HIDE+="${BASH_REMATCH[1]} "
done

# ---- lock: noclobber create is atomic and needs no external program ----
tries=0
set -C
until { : > "$LOCK"; } 2>/dev/null; do
  tries=$((tries+1))
  if [ "$tries" -gt 60 ]; then rm -rf "$LOCK"; tries=0; continue; fi   # stale lock (~3 s)
  sleep 0.05
done
set +C
trap 'rm -f "$LOCK"' EXIT

# ---- read state, update this session, prune dead ones (all in bash) ----
ids=(); projs=(); sts=(); pids=(); starts=(); upds=(); labs=(); wstarts=(); lasts=()
found=0
if [ -f "$STATE" ]; then
  while IFS="$TAB" read -r id proj st pid start upd lab wstart last; do
    [ -n "$id" ] || continue
    [ "$lab" = "-" ] && lab=""   # tab-separated reads collapse empty fields, so "no lab" is stored as "-"
    if [ "$id" = "$SID" ]; then
      found=1
      # the session moved on since the watcher looked: leave everything as it is
      if [ "$EVENT" = "BackgroundDone" ]; then get expect; [ "$st" = "working" ] && [ "$upd" = "$REPLY" ] || exit 0; fi
      [ "$STATUS" = "remove" ] && continue
      [ -n "$PROJECT" ] || PROJECT="$proj"
      [ -n "$STATUS" ] || STATUS="$st"
      [ "$EVENT" = "SessionStart" ] && pid="$(find_pid)"
      st="$STATUS"; proj="$PROJECT"; lab="$LAB"
      [ -n "$EVENT_FOR_MAIN" ] && upd="$NOW"
      tick
    else
      alive=1
      if [ -n "$pid" ] && [ "$pid" -gt 1 ] 2>/dev/null; then kill -0 "$pid" 2>/dev/null || alive=0; fi
      [ $((NOW - ${upd:-0})) -gt 43200 ] && alive=0
      case "$HIDE" in *" $id "*) alive=0 ;; esac   # comes back by itself with its next event
      [ "$alive" = 1 ] || continue
    fi
    ids+=("$id"); projs+=("$proj"); sts+=("$st"); pids+=("${pid:-0}"); starts+=("${start:-$NOW}"); upds+=("${upd:-$NOW}"); labs+=("$lab"); wstarts+=("${wstart:-0}"); lasts+=("${last:-0}")
  done < "$STATE"
fi
[ "$found" = 0 ] && [ "$EVENT" = "BackgroundDone" ] && exit 0
if [ "$found" = 0 ] && [ "$STATUS" != "remove" ]; then
  wstart=0; last=0; tick
  ids+=("$SID"); projs+=("${PROJECT:-~}"); sts+=("${STATUS:-idle}"); pids+=("$(find_pid)"); starts+=("$NOW"); upds+=("$NOW"); labs+=("$LAB"); wstarts+=("$wstart"); lasts+=("$last")
fi

# ---- subagents: one row per live subagent (parent sid, agent id, type, status, start, update) ----
s_sid=(); s_aid=(); s_type=(); s_st=(); s_start=(); s_upd=()
sfound=0
alive_parent() { local x; for x in "${ids[@]}"; do [ "$x" = "$1" ] && return 0; done; return 1; }
if [ -f "$SUBS" ]; then
  while IFS="$TAB" read -r psid aid atype ast astart aupd; do
    [ -n "$aid" ] || continue
    if [ "$psid" = "$SID" ] && [ "$aid" = "$AID" ]; then
      sfound=1
      [ "$SUBACT" = "remove" ] && continue
      ast="working"; aupd="$NOW"; [ -n "$ATYPE" ] && atype="$ATYPE"
    fi
    [ "$SUBACT" = "clear" ] && [ "$psid" = "$SID" ] && continue
    alive_parent "$psid" || continue
    [ $((NOW - ${aupd:-0})) -gt 1800 ] && continue   # a missed SubagentStop: drop after 30 min of silence
    s_sid+=("$psid"); s_aid+=("$aid"); s_type+=("$atype"); s_st+=("$ast"); s_start+=("${astart:-$NOW}"); s_upd+=("${aupd:-$NOW}")
  done < "$SUBS"
fi
if [ "$sfound" = 0 ] && { [ "$SUBACT" = "add" ] || [ "$SUBACT" = "work" ]; } && alive_parent "$SID"; then
  s_sid+=("$SID"); s_aid+=("$AID"); s_type+=("${ATYPE:-agent}"); s_st+=("working"); s_start+=("$NOW"); s_upd+=("$NOW")
fi

# ---- sort by start time (insertion sort on a handful of rows) ----
n=${#ids[@]}
order=()
for ((i = 0; i < n; i++)); do
  j=${#order[@]}; order+=("$i")
  while [ "$j" -gt 0 ] && [ "${starts[${order[$((j-1))]}]}" -gt "${starts[$i]}" ] 2>/dev/null; do
    order[$j]=${order[$((j-1))]}; j=$((j-1))
  done
  order[$j]=$i
done

state_out=""; js=""; subs_out=""
for ((m = 0; m < ${#s_aid[@]}; m++)); do
  subs_out+="${s_sid[$m]}$TAB${s_aid[$m]}$TAB${s_type[$m]}$TAB${s_st[$m]}$TAB${s_start[$m]}$TAB${s_upd[$m]}"$'\n'
done
for k in "${order[@]}"; do
  state_out+="${ids[$k]}$TAB${projs[$k]}$TAB${sts[$k]}$TAB${pids[$k]}$TAB${starts[$k]}$TAB${upds[$k]}$TAB${labs[$k]:--}$TAB${wstarts[$k]}$TAB${lasts[$k]}"$'\n'
  sj=""
  for ((m = 0; m < ${#s_aid[@]}; m++)); do
    [ "${s_sid[$m]}" = "${ids[$k]}" ] || continue
    [ -n "$sj" ] && sj+=","
    sj+="{\"id\":\"${s_aid[$m]}\",\"type\":\"${s_type[$m]}\",\"status\":\"${s_st[$m]}\",\"started\":$((${s_start[$m]:-0}+0))}"
  done
  [ -n "$js" ] && js+=","
  js+="{\"id\":\"${ids[$k]}\",\"project\":\"${projs[$k]}\",\"status\":\"${sts[$k]}\",\"lab\":\"${labs[$k]}\",\"pid\":$((${pids[$k]:-0}+0)),\"started\":$((${starts[$k]:-0}+0)),\"updated\":$((${upds[$k]:-0}+0)),\"workStart\":$((${wstarts[$k]:-0}+0)),\"lastWork\":$((${lasts[$k]:-0}+0)),\"subs\":[$sj]}"
done
printf '%s' "$state_out" > "$STATE"
printf '%s' "$subs_out" > "$SUBS"
printf 'window.LETS_OFFICE_ROSTER={"updated":%s,"sessions":[%s]};\n' "$NOW" "$js" > "$ROSTER"

# ---- background work: note what Stop reported (types and statuses only) and watch shells until they end ----
if [ "$EVENT" = "Stop" ] && [ -n "$BGLOG" ]; then
  printf '%s %s %s\n' "$NOW" "${SID:0:8}" "$BGLOG" > "$OFFICE_DIR/last-background.log"
fi
if [ "$WATCH" = 1 ]; then
  bash "${BASH_SOURCE[0]%/*}/office-watch.sh" "$SID" "$NOW" </dev/null >/dev/null 2>&1 &
  disown
fi

# ---- keep the page next to roster.js so it can load it over file:// ----
if [ "$EVENT" = "SessionStart" ] && [ -n "${CLAUDE_PLUGIN_ROOT:-}" ] && [ -f "$CLAUDE_PLUGIN_ROOT/office/index.html" ]; then
  if ! cmp -s "$CLAUDE_PLUGIN_ROOT/office/index.html" "$OFFICE_DIR/index.html"; then
    cp "$CLAUDE_PLUGIN_ROOT/office/index.html" "$OFFICE_DIR/index.html"
  fi
fi
exit 0
