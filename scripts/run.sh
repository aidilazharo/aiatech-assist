#!/usr/bin/env bash
# ATGV server launcher. Install as ~/run.sh (for root: /root/run.sh).
set -euo pipefail
umask 077
export GIT_TERMINAL_PROMPT=0
export PATH="${HOME:-/nonexistent}/.local/bin:${HOME:-/nonexistent}/.npm-global/bin:${HOME:-/nonexistent}/bin:${PATH:-/usr/local/bin:/usr/bin:/bin}:/usr/local/bin:/usr/bin:/bin"
LAUNCH_HOME="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
BASE="$LAUNCH_HOME/extension-library"
REPO="$BASE/aiatech-assist"
LOCK="$BASE/.atgv-launcher.lock"
TARGET="$BASE/server-runner.sh"
LOGROOT="$LAUNCH_HOME/logs"
LAUNCH_LOG=''
tmp=''
launch_log(){
  local line
  line="$(date -u '+%Y-%m-%dT%H:%M:%SZ') [ATGV launcher] $*"
  printf '%s\n' "$line"
  if [[ -n "$LAUNCH_LOG" ]]; then printf '%s\n' "$line" >> "$LAUNCH_LOG"; fi
}
fail(){ launch_log "ERROR: $*" >&2; exit 1; }
finish(){
  local rc="$1"
  if [[ -n "$tmp" ]]; then rm -f -- "$tmp" || true; fi
  launch_log "Exit status: $rc" || true
}
# Capture console output without recording configured secrets. Detailed
# build/test logs remain the authoritative issue-linked evidence.
log_stream(){
  python3 -u -c '
import os,re,sys
keys=("GITHUB_PAT","GH_TOKEN","GITHUB_TOKEN","GITHUB_USER_EMAIL","ATLASSIAN_USER_EMAIL","ATLASSIAN_API_TOKEN","JIRA_API_TOKEN","OPENAI_API_KEY","CODEX_API_KEY")
values=sorted({os.environ.get(k,"") for k in keys}-{""},key=len,reverse=True)
with open(sys.argv[1],"a",encoding="utf-8") as log:
    for line in sys.stdin:
        for value in values: line=line.replace(value,"[REDACTED]")
        line=re.sub(r"(?i)\b(Bearer|Basic)\s+[A-Za-z0-9+/_=.-]+",r"\1 [REDACTED]",line)
        line=re.sub(r"\b(?:gh[pousr]_|github_pat_|sk-|ATATT)[A-Za-z0-9_-]+","[REDACTED]",line)
        line=re.sub(r"(https?://)[^\s/@]+:[^\s/@]+@",r"\1[REDACTED]@",line)
        log.write(line);log.flush()
        sys.stdout.write(line);sys.stdout.flush()
' "$LAUNCH_LOG"
}
usage(){ cat <<'EOF'
Usage: ~/run.sh [MODE]
  (none)          Check/clone sibling projects, then existing scheduled release pipeline
  --projects      Check/clone esports, phd and schoolday; report remote status
  --sync-projects Check/clone and fast-forward clean main checkouts only
  --build-full    Full tests; version increment when weekday release rules permit
  --build-package Package only; no base version increment or AI source repair
  --headless      Real isolated VS Code extension-host smoke test
  --br-upload     Local BR document import and chunking test
  --health-only   Server, repositories and test module health
  --issues        Report failures and reconcile linked resolved logs
  --cleanup       Consolidate positively identified ATGV files from parent home
  --check         Validate fetched scripts without running builds
  --help          Show this menu
EOF
}
case "${1:-}" in ''|--projects|--sync-projects|--check|--health-only|--build-full|--build-package|--headless|--br-upload|--issues|--cleanup) ;; --help|-h) usage; exit 0 ;; *) usage >&2; exit 2 ;; esac
[[ $# -le 1 ]] || fail 'Unexpected arguments.'
for tool in git flock mktemp chmod mv bash stat python3 date mkdir timeout find; do command -v "$tool" >/dev/null || fail "Missing command: $tool"; done
[[ ! -L "$LOGROOT" ]] || fail 'Unsafe logs directory symlink.'
mkdir -p -- "$LOGROOT"
[[ -d "$LOGROOT" && -O "$LOGROOT" ]] || fail 'Logs directory must be owned by the launcher.'
chmod 700 -- "$LOGROOT"
LAUNCH_LOG="$(mktemp "$LOGROOT/run-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX.log")"
trap 'finish "$?"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
launch_log "Started mode: ${1:-scheduled}"
launch_log "Session log: $LAUNCH_LOG"
[[ -d "$BASE" && ! -L "$BASE" && -O "$BASE" ]] || fail "Missing or unsafe extension-library directory. Install run.sh in its parent directory."
[[ ! -L "$LOCK" && ( ! -e "$LOCK" || ( -f "$LOCK" && -O "$LOCK" ) ) ]] || fail 'Unsafe launcher lock.'
exec 9>>"$LOCK"
if ! flock -n 9; then launch_log 'Already running; skipped.'; exit 0; fi
# Parse only known literal assignments. Never execute the dotenv file.
cred="$LAUNCH_HOME/credentials/.env"
if [[ ! -e "$cred" && ! -L "$cred" && ( -e "$BASE/credentials/.env" || -L "$BASE/credentials/.env" ) ]]; then
  fail "Move extension-library/credentials to the launcher parent directory before running."
fi
if [[ -e "$cred" || -L "$cred" ]]; then
  [[ -d "$LAUNCH_HOME/credentials" && ! -L "$LAUNCH_HOME/credentials" && -O "$LAUNCH_HOME/credentials" && ! -L "$cred" && -f "$cred" && -O "$cred" ]] || fail 'Unsafe credentials file.'
  [[ "$(stat -c %a "$LAUNCH_HOME/credentials")" == 700 ]] || fail "credentials directory requires chmod 700."
  [[ "$(stat -c %a "$cred")" =~ ^[46]00$ ]] || fail 'credentials/.env requires chmod 600 (or 400).'
  while IFS= read -r line || [[ -n "$line" ]]; do
    line=${line%$'\r'}
    [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
    [[ "$line" =~ ^(GITHUB_USER_EMAIL|GITHUB_PAT|ATLASSIAN_USER_EMAIL|ATLASSIAN_API_TOKEN)=(.*)$ ]] || fail 'Invalid dotenv key or syntax.'
    key=${BASH_REMATCH[1]}; value=${BASH_REMATCH[2]}
    if [[ "$value" == \"*\" || "$value" == \'*\' ]]; then value=${value:1:${#value}-2}; fi
    [[ -n "$value" && ! "$value" =~ [[:space:]] ]] || fail 'Empty or whitespace-containing credential.'
    printf -v "$key" '%s' "$value"; export "$key"
  done < "$cred"
  unset line key value
  if [[ -n "${GITHUB_PAT:-}" ]]; then
    command -v gh >/dev/null || fail 'GitHub CLI required for PAT authentication.'
    export GH_TOKEN="$GITHUB_PAT"
    export GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=credential.https://github.com.helper GIT_CONFIG_VALUE_0='' GIT_CONFIG_KEY_1=credential.https://github.com.helper GIT_CONFIG_VALUE_1='!gh auth git-credential'
  fi
  launch_log 'Protected credentials loaded (values not logged).'
fi
# Manage only the three explicitly approved sibling repositories. Never run
# their application code, install dependencies, reset, clean, or push.
project_git(){
  timeout --kill-after=10s 300s git -c core.hooksPath=/dev/null -c core.fsmonitor=false "$@"
}
check_project(){
  local name="$1" action="$2" dir="$LAUNCH_HOME/$1" url="https://github.com/aidilazharo/$1.git"
  local origin root dirty branch counts ahead behind
  launch_log "===== Project: $name ($dir) ====="
  if [[ -L "$dir" || ( -e "$dir" && ( ! -d "$dir" || ! -O "$dir" ) ) ]]; then
    launch_log "$name: ERROR unsafe folder; untouched."; return 1
  fi
  if [[ ! -d "$dir" || -z "$(find "$dir" -mindepth 1 -maxdepth 1 -print -quit)" ]]; then
    if [[ "$action" == audit ]]; then launch_log "$name: missing or empty; use --projects to clone."; return 1; fi
    if ! project_git clone --branch main --single-branch -- "$url" "$dir" 2>&1 | log_stream; then
      launch_log "$name: ERROR clone failed."; return 1
    fi
    launch_log "$name: cloned main."
  fi
  if [[ -L "$dir/.git" ]] || ! root=$(project_git -C "$dir" rev-parse --show-toplevel 2>/dev/null) || [[ "$root" != "$dir" ]]; then
    launch_log "$name: ERROR not its own Git checkout; existing files preserved."; return 1
  fi
  # Read configured origin, not an effective URL containing a rewritten token.
  if ! origin=$(project_git -C "$dir" config --get-all remote.origin.url); then
    launch_log "$name: ERROR no origin; untouched."; return 1
  fi
  case "$origin" in
    "https://github.com/aidilazharo/$name"|"$url"|"git@github.com:aidilazharo/$name.git"|"ssh://git@github.com/aidilazharo/$name.git") ;;
    *) launch_log "$name: ERROR unexpected origin; untouched."; return 1 ;;
  esac
  if ! project_git -C "$dir" fetch --no-tags origin '+refs/heads/main:refs/remotes/origin/main' 2>&1 | log_stream; then
    launch_log "$name: ERROR fetch failed; local files preserved."; return 1
  fi
  if ! dirty=$(project_git -C "$dir" status --porcelain --untracked-files=normal) ||
     ! branch=$(project_git -C "$dir" branch --show-current) ||
     ! counts=$(project_git -C "$dir" rev-list --left-right --count HEAD...refs/remotes/origin/main); then
    launch_log "$name: ERROR unable to inspect checkout."; return 1
  fi
  read -r ahead behind <<< "$counts"
  launch_log "$name: branch=${branch:-detached}; ahead=$ahead; behind=$behind; local changes=$([[ -n "$dirty" ]] && echo yes || echo no)."
  if [[ "$action" == sync ]]; then
    if [[ "$branch" != main || -n "$dirty" || "$ahead" != 0 ]]; then
      launch_log "$name: UPDATE SKIPPED (local changes, non-main branch or local commits); untouched."; return 1
    fi
    if [[ "$behind" != 0 ]]; then
      if ! project_git -C "$dir" merge --ff-only --no-overwrite-ignore refs/remotes/origin/main 2>&1 | log_stream; then
        launch_log "$name: ERROR fast-forward refused."; return 1
      fi
      launch_log "$name: updated to $(project_git -C "$dir" rev-parse --short HEAD)."
    else launch_log "$name: already up to date."; fi
  elif [[ "$behind" != 0 ]]; then
    launch_log "$name: remote updates available; use --sync-projects to apply safely."
  fi
  return 0
}
project_rc=0
case "${1:-}" in
  ''|--projects|--sync-projects|--health-only)
    action=check
    [[ "${1:-}" != --sync-projects ]] || action=sync
    [[ "${1:-}" != --health-only ]] || action=audit
    for name in esports phd schoolday; do
      check_project "$name" "$action" || project_rc=1
    done
    launch_log "Project checks exit status: $project_rc"
    case "${1:-}" in --projects|--sync-projects) exit "$project_rc" ;; esac
    ;;
esac
[[ -d "$REPO" && ! -L "$REPO" ]] || fail 'Missing or unsafe extension checkout.'
[[ "$(git -C "$REPO" rev-parse --show-toplevel)" == "$REPO" ]] || fail 'Invalid extension checkout root.'
if git -C "$BASE" rev-parse --is-inside-work-tree >/dev/null 2>&1; then fail 'Install outside Git checkouts.'; fi
origin="$(git -C "$REPO" remote get-url --all origin)" || fail 'Missing origin.'
case "$origin" in https://github.com/aidilazharo/aiatech-assist|https://github.com/aidilazharo/aiatech-assist.git|git@github.com:aidilazharo/aiatech-assist.git|ssh://git@github.com/aidilazharo/aiatech-assist.git) ;; *) fail 'Unexpected origin.';; esac
[[ ! -L "$TARGET" && ( ! -e "$TARGET" || ( -f "$TARGET" && -O "$TARGET" ) ) ]] || fail 'Unsafe runner destination.'
git -C "$REPO" fetch --no-tags origin '+refs/heads/main:refs/remotes/origin/main' 2>&1 | log_stream || fail 'Fetch failed; existing runner preserved, not executed.'
revision="$(git -C "$REPO" rev-parse --verify 'refs/remotes/origin/main^{commit}')" || fail 'Cannot resolve trusted main.'
[[ "$revision" =~ ^[a-f0-9]{40}$ ]] || fail 'Invalid revision.'
entry="$(git -C "$REPO" ls-tree "$revision" -- scripts/server-runner.sh)" || fail 'Cannot inspect runner.'
[[ "$entry" =~ ^100(644|755)[[:space:]]blob[[:space:]] ]] || fail 'Runner is not a tracked regular file.'
tmp="$(mktemp "$BASE/.atgv-runner.XXXXXXXX.sh")" || fail 'Cannot create temporary runner.'
git -C "$REPO" show "$revision:scripts/server-runner.sh" > "$tmp" || fail 'Cannot retrieve runner.'
[[ -s "$tmp" ]] && bash -n "$tmp" || fail 'Runner validation failed; existing copy preserved.'
chmod +x -- "$tmp" || fail 'Cannot make runner executable.'
mv -fT -- "$tmp" "$TARGET" || fail 'Atomic replacement failed.'
tmp=''
launch_log "Runner updated from $revision"
export ATGV_RUNNER_REVISION="$revision"
export ATGV_LAUNCH_HOME="$LAUNCH_HOME"
export ATGV_SERVER_LOG_ROOT="$LOGROOT"
# Keep the lock until the runner and log writer finish; preserve runner status.
set +e
/bin/bash "$TARGET" "$@" 2>&1 | log_stream
statuses=("${PIPESTATUS[@]}")
set -e
if (( statuses[1] != 0 )); then fail 'Session log writer failed.'; fi
if (( statuses[0] != 0 )); then exit "${statuses[0]}"; fi
exit "$project_rc"
