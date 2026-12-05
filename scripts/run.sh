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
fail(){ printf '[ATGV launcher] ERROR: %s\n' "$*" >&2; exit 1; }
usage(){ cat <<'EOF'
Usage: ~/run.sh [MODE]
  (none)          Existing scheduled release pipeline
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
case "${1:-}" in ''|--check|--health-only|--build-full|--build-package|--headless|--br-upload|--issues|--cleanup) ;; --help|-h) usage; exit 0 ;; *) usage >&2; exit 2 ;; esac
[[ $# -le 1 ]] || fail 'Unexpected arguments.'
for tool in git flock mktemp chmod mv bash stat; do command -v "$tool" >/dev/null || fail "Missing command: $tool"; done
[[ -d "$BASE" && ! -L "$BASE" && -O "$BASE" ]] || fail "Missing or unsafe extension-library directory. Install run.sh in its parent directory."
[[ ! -L "$LOCK" && ( ! -e "$LOCK" || ( -f "$LOCK" && -O "$LOCK" ) ) ]] || fail 'Unsafe launcher lock.'
exec 9>>"$LOCK"
if ! flock -n 9; then printf '[ATGV launcher] Already running; skipped.\n'; exit 0; fi
[[ -d "$REPO" && ! -L "$REPO" ]] || fail 'Missing or unsafe extension checkout.'
[[ "$(git -C "$REPO" rev-parse --show-toplevel)" == "$REPO" ]] || fail 'Invalid extension checkout root.'
if git -C "$BASE" rev-parse --is-inside-work-tree >/dev/null 2>&1; then fail 'Install outside Git checkouts.'; fi
origin="$(git -C "$REPO" remote get-url --all origin)" || fail 'Missing origin.'
case "$origin" in https://github.com/aidilazharo/aiatech-assist|https://github.com/aidilazharo/aiatech-assist.git|git@github.com:aidilazharo/aiatech-assist.git|ssh://git@github.com/aidilazharo/aiatech-assist.git) ;; *) fail 'Unexpected origin.';; esac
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
  printf '[ATGV launcher] Protected credentials loaded (values not logged).\n'
fi
[[ ! -L "$TARGET" && ( ! -e "$TARGET" || ( -f "$TARGET" && -O "$TARGET" ) ) ]] || fail 'Unsafe runner destination.'
git -C "$REPO" fetch --no-tags origin '+refs/heads/main:refs/remotes/origin/main' || fail 'Fetch failed; existing runner preserved, not executed.'
revision="$(git -C "$REPO" rev-parse --verify 'refs/remotes/origin/main^{commit}')" || fail 'Cannot resolve trusted main.'
[[ "$revision" =~ ^[a-f0-9]{40}$ ]] || fail 'Invalid revision.'
entry="$(git -C "$REPO" ls-tree "$revision" -- scripts/server-runner.sh)" || fail 'Cannot inspect runner.'
[[ "$entry" =~ ^100(644|755)[[:space:]]blob[[:space:]] ]] || fail 'Runner is not a tracked regular file.'
tmp="$(mktemp "$BASE/.atgv-runner.XXXXXXXX.sh")" || fail 'Cannot create temporary runner.'
trap 'rm -f -- "$tmp"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
git -C "$REPO" show "$revision:scripts/server-runner.sh" > "$tmp" || fail 'Cannot retrieve runner.'
[[ -s "$tmp" ]] && bash -n "$tmp" || fail 'Runner validation failed; existing copy preserved.'
chmod +x -- "$tmp" || fail 'Cannot make runner executable.'
mv -fT -- "$tmp" "$TARGET" || fail 'Atomic replacement failed.'
trap - EXIT
printf '[ATGV launcher] Runner updated from %s\n' "$revision"
export ATGV_RUNNER_REVISION="$revision"
export ATGV_LAUNCH_HOME="$LAUNCH_HOME"
exec /bin/bash "$TARGET" "$@"
