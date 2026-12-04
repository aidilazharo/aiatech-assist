#!/usr/bin/env bash
# Stable cron bootstrap. Install beside the dedicated Git checkouts, not inside one.
set -euo pipefail
umask 077
export GIT_TERMINAL_PROMPT=0
export PATH="${HOME:-/nonexistent}/.local/bin:${HOME:-/nonexistent}/.npm-global/bin:${HOME:-/nonexistent}/bin:${PATH:-/usr/local/bin:/usr/bin:/bin}:/usr/local/bin:/usr/bin:/bin"
BASE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
REPO="$BASE/aiatech-assist"
LOCK="$BASE/.atgv-launcher.lock"
TARGET="$BASE/server-runner.sh"
fail() { printf '[ATGV launcher] ERROR: %s\n' "$*" >&2; exit 1; }
case "${1:-}" in ''|--check|--health-only) ;; *) fail 'Usage: run.sh [--check|--health-only]';; esac
[[ $# -le 1 ]] || fail 'Unexpected arguments.'
for tool in git flock mktemp chmod mv bash; do command -v "$tool" >/dev/null || fail "Missing command: $tool"; done
[[ ! -L "$LOCK" && ( ! -e "$LOCK" || ( -f "$LOCK" && -O "$LOCK" ) ) ]] || fail 'Unsafe launcher lock.'
exec 9>>"$LOCK"
if ! flock -n 9; then printf '[ATGV launcher] Already running; skipped.\n'; exit 0; fi
[[ -d "$REPO" && ! -L "$REPO" ]] || fail 'Missing or unsafe extension checkout.'
[[ "$(git -C "$REPO" rev-parse --show-toplevel)" == "$REPO" ]] || fail 'Invalid extension checkout root.'
if git -C "$BASE" rev-parse --is-inside-work-tree >/dev/null 2>&1; then fail 'Install outside Git checkouts.'; fi
origin="$(git -C "$REPO" remote get-url --all origin)" || fail 'Missing origin.'
case "$origin" in https://github.com/aidilazharo/aiatech-assist|https://github.com/aidilazharo/aiatech-assist.git|git@github.com:aidilazharo/aiatech-assist.git|ssh://git@github.com/aidilazharo/aiatech-assist.git) ;; *) fail 'Unexpected origin.';; esac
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
# Inherit the launcher lock and pin all scripts to the same fetched commit.
export ATGV_RUNNER_REVISION="$revision"
exec /bin/bash "$TARGET" "$@"
