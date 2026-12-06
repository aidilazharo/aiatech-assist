#!/usr/bin/env bash
# ATGV server health check and sequential runner. Execute the tracked script from the dedicated checkout.
set -euo pipefail
umask 077
export GIT_TERMINAL_PROMPT=0
export PATH="${HOME:-/nonexistent}/.local/bin:${HOME:-/nonexistent}/.npm-global/bin:${HOME:-/nonexistent}/bin:${PATH:-/usr/local/bin:/usr/bin:/bin}:/usr/local/bin:/usr/bin:/bin"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
# Keep state, locks and temporary release helpers outside the checkout.
# Retain compatibility with an older installed runner during migration.
BASE="$(cd -- "${HOME:?HOME required}/extension-library" && pwd -P)"
REPO="$BASE/aiatech-assist"
[[ "$SCRIPT_DIR" == "$REPO/scripts" || "$SCRIPT_DIR" == "$BASE" ]] || { printf 'Unexpected runner location.\n' >&2; exit 1; }
EXPECTED='aidilazharo/aiatech-assist'
MODE=run
case "${1:-}" in
    '') ;;
    --check) MODE=check ;;
    --health-only) MODE=health ;;
    --build-full) MODE=full ;;
    --build-package) MODE=package ;;
    --headless) MODE=headless ;;
    --br-upload) MODE=br ;;
    --issues) MODE=issues ;;
    --cleanup) MODE=cleanup ;;
    *) printf 'Use run.sh --help for supported modes.\n' >&2; exit 2 ;;
esac
[[ $# -le 1 ]] || { printf 'Unexpected arguments.\n' >&2; exit 2; }

# Log only operational summaries; do not dump environment variables or raw system journals.
log() { printf '[%s] [ATGV server] %s\n' "$(TZ=Asia/Kuala_Lumpur date '+%F %T %Z')" "$*"; }
warn() { log "WARNING: $*" >&2; }
fail() { log "ERROR: $*" >&2; exit 1; }
temp_scripts=()
cleanup() { if ((${#temp_scripts[@]})); then rm -f -- "${temp_scripts[@]}"; fi; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Report system capacity, errors and available upgrades without modifying the OS.
health_check() {
    local disk_kb disk_inodes mem_kb mem_total cpus load failed errors updates cpu os tool version
    log '===== SERVER HEALTH ====='
    os=$( ( . /etc/os-release && printf '%s' "${PRETTY_NAME:-Unknown}" ) 2>/dev/null || uname -s )
    log "OS: $os | Kernel: $(uname -r) | Architecture: $(uname -m)"
    cpus=$(getconf _NPROCESSORS_ONLN 2>/dev/null || printf '1')
    cpu=$(awk -F ': *' '/^model name|^Hardware/{print $2;exit}' /proc/cpuinfo 2>/dev/null || true)
    log "CPU: ${cpu:-unknown} | Logical cores: $cpus"
    load=$(awk '{print $1, $2, $3}' /proc/loadavg 2>/dev/null || printf 'unavailable')
    log "Load averages (1/5/15 min): $load"
    if command -v uptime >/dev/null; then log "Uptime: $(uptime -p 2>/dev/null || uptime)"; fi
    if [[ -r /proc/meminfo ]]; then
        mem_kb=$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)
        mem_total=$(awk '/^MemTotal:/{print $2}' /proc/meminfo)
        if [[ $mem_kb =~ ^[0-9]+$ && $mem_total =~ ^[0-9]+$ ]]; then
            log "RAM: $((mem_kb/1024)) MiB available / $((mem_total/1024)) MiB total"
            ((mem_kb >= 524288)) || warn 'Less than 512 MiB available RAM; investigate before heavy builds.'
        fi
        awk '/^SwapTotal:/{t=$2} /^SwapFree:/{f=$2} END{printf "[ATGV health] Swap: %d MiB free / %d MiB total\n", f/1024,t/1024}' /proc/meminfo
    fi
    df -hP -- "$BASE" / || fail 'Cannot inspect disk usage.'
    disk_kb=$(df -Pk -- "$BASE" | awk 'NR==2{print $4}')
    disk_inodes=$(df -Pi -- "$BASE" | awk 'NR==2{print $4}')
    [[ $disk_kb =~ ^[0-9]+$ ]] || fail 'Cannot determine workspace free space.'
    [[ $disk_inodes =~ ^[0-9]+$ ]] || warn 'Cannot determine workspace free inodes.'
    if [[ $disk_inodes =~ ^[0-9]+$ ]] && ((disk_inodes < 1000)); then fail 'Fewer than 1,000 free workspace inodes.'; fi
    ((disk_kb >= 2097152)) || fail 'Workspace has less than 2 GiB free disk space.'
    ((disk_kb >= 10485760)) || warn 'Workspace has less than 10 GiB free disk space.'
    [[ ! -e /var/run/reboot-required ]] || warn 'OS reports a reboot is required.'
    if command -v systemctl >/dev/null && [[ -d /run/systemd/system ]]; then
        if failed=$(systemctl --failed --no-legend --no-pager 2>/dev/null); then
            failed=$(printf '%s\n' "$failed" | awk 'NF{n++}END{print n+0}')
            log "Failed systemd units: $failed"
            ((failed == 0)) || warn 'Inspect failed services locally with systemctl --failed.'
        else warn 'Failed-unit status unavailable.'; fi
    else log 'systemd status unavailable.'; fi
    if command -v journalctl >/dev/null; then
        if errors=$(journalctl --quiet --no-pager --since '24 hours ago' -p err -o cat 2>/dev/null | awk 'NF{n++}END{print n+0}'); then
            log "Readable system journal error lines (24h): $errors"
            ((errors == 0)) || warn 'Recent system errors found; inspect journalctl locally.'
            log 'Journal count may be partial under an unprivileged account.'
        else warn 'System journal not accessible.'; fi
    fi
    # Cached package metadata only: never apt update/upgrade, restart or reboot in cron.
    if command -v apt-get >/dev/null; then
        if updates=$(timeout 25s apt-get -s -o Debug::NoLocking=1 upgrade 2>/dev/null | awk '/^Inst /{n++}END{print n+0}'); then
            log "Available package upgrades (cached metadata): $updates"
            ((updates == 0)) || warn 'Review upgrades in a separate maintenance window.'
        else warn 'Cached upgrade check unavailable.'; fi
    fi
    for tool in git node npm python3 gh codex code Xvfb xvfb-run; do
        if command -v "$tool" >/dev/null; then
            case "$tool" in
                git|node|npm|python3|gh|codex) version=$(timeout 5s "$tool" --version 2>/dev/null | head -n 1 || true); log "$tool: ${version:-installed}" ;;
                *) log "$tool: installed" ;;
            esac
        else warn "$tool not found on PATH"; fi
    done
    if [[ -f "$BASE/test-tools"/node_modules/@vscode/test-electron/package.json ]]; then log 'VS Code Electron test tooling: installed'; else warn 'VS Code Electron test tooling not found in default path.'; fi
    log 'Health checks complete (no automatic upgrades or repairs applied).'
}

# All pipeline runs share the previous launcher's lock and respect legacy release jobs.
for tool in bash flock mktemp git python3 timeout; do
    command -v "$tool" >/dev/null || fail "Required command missing: $tool"
done
LOCK="$BASE/.atgv-launcher.lock"
[[ ! -L "$LOCK" && ( ! -e "$LOCK" || ( -f "$LOCK" && -O "$LOCK" ) ) ]] || fail 'Unsafe launcher lock.'
# The bootstrap holds FD 9 across exec. Direct calls acquire their own lock.
if [[ /proc/$$/fd/9 -ef "$LOCK" ]]; then
    inherited_lock=1
else
    inherited_lock=0
    exec 9>>"$LOCK"
fi
if ! flock -n 9; then log 'Already running; skipped.'; exit 0; fi
if [[ "$MODE" =~ ^(run|check|full|package)$ ]]; then health_check; fi
BUILD_LOCK="$BASE/.atgv-release.lock"
[[ ! -L "$BUILD_LOCK" && ( ! -e "$BUILD_LOCK" || ( -f "$BUILD_LOCK" && -O "$BUILD_LOCK" ) ) ]] || fail 'Unsafe release lock.'
exec 8>>"$BUILD_LOCK"
if ! flock -n 8; then log 'Existing build running; skipped.'; exit 0; fi

# Verify the exact dedicated source checkout and origin before retrieving executable code.
[[ -d "$REPO" && ! -L "$REPO" ]] || fail "Missing or unsafe checkout: $REPO"
root="$(git -C "$REPO" rev-parse --show-toplevel)" || fail 'Invalid extension checkout.'
[[ "$(cd -- "$root" && pwd -P)" == "$REPO" ]] || fail 'Extension checkout is not a Git root.'
if git -C "$BASE" rev-parse --is-inside-work-tree >/dev/null 2>&1; then fail 'Server state directory must be outside Git checkouts.'; fi
origin="$(git -C "$REPO" remote get-url --all origin)" || fail 'Missing Git origin.'
case "$origin" in
    "https://github.com/$EXPECTED"|"https://github.com/$EXPECTED.git"|"git@github.com:$EXPECTED.git"|"ssh://git@github.com/$EXPECTED.git") ;;
    *) fail 'Unexpected Git origin; refusing to execute remote code.' ;;
esac

# Use the launcher's pinned revision, or fetch once when invoked directly.
if (( inherited_lock )) && [[ -n "${ATGV_RUNNER_REVISION:-}" ]]; then
    revision="$ATGV_RUNNER_REVISION"
    [[ "$revision" == "$(git -C "$REPO" rev-parse --verify 'refs/remotes/origin/main^{commit}')" ]] || fail 'Trusted main moved during launch; retry next cycle.'
else
    log 'Fetching latest trusted main...'
    git -C "$REPO" fetch --no-tags origin '+refs/heads/main:refs/remotes/origin/main' || fail 'Fetch failed; no stale builder executed.'
    revision="$(git -C "$REPO" rev-parse --verify 'refs/remotes/origin/main^{commit}')" || fail 'Cannot resolve main.'
fi
[[ "$revision" =~ ^[a-f0-9]{40}$ ]] || fail 'Invalid revision.'
# The executable itself must match the trusted main blob, even on direct
# invocation. A dirty or stale checkout must not run a different runner.
entry=$(git -C "$REPO" ls-tree "$revision" -- scripts/server-runner.sh) || fail 'Cannot inspect trusted runner.'
[[ "$entry" =~ ^100(644|755)[[:space:]]blob[[:space:]]([a-f0-9]{40})[[:space:]] ]] || fail 'Invalid trusted runner entry.'
runner_blob="${BASH_REMATCH[2]}"
runner_path="$SCRIPT_DIR/server-runner.sh"
[[ -f "$runner_path" && ! -L "$runner_path" && -O "$runner_path" ]] || fail 'Unsafe runner file.'
[[ "$(git -C "$REPO" hash-object --no-filters -- "$runner_path")" == "$runner_blob" ]] || fail 'Runner differs from trusted main; synchronize before executing.'

# Materialize only regular tracked scripts into BASE, outside the mutable checkout.
fetch_script() {
    local name="$1" entry path
    entry=$(git -C "$REPO" ls-tree "$revision" -- "scripts/$name") || fail "Cannot inspect $name"
    [[ "$entry" =~ ^100(644|755)[[:space:]]blob[[:space:]] ]] || fail "Not a tracked regular script: $name"
    path=$(mktemp "$BASE/.atgv-script.XXXXXXXX.sh") || fail "Cannot create temporary $name"
    temp_scripts+=("$path")
    git -C "$REPO" show "$revision:scripts/$name" > "$path" || fail "Cannot retrieve $name"
    [[ -s "$path" ]] && bash -n "$path" || fail "Invalid Bash script: $name"
    chmod +x -- "$path" || fail "Cannot make $name executable."
    FETCHED_SCRIPT="$path"
}
export ATGV_SERVER_BASE="$BASE" ATGV_SERVER_REPO="$REPO" ATGV_SERVER_REVISION="$revision"
LOGROOT="${HOME:?HOME required}/logs"
if [[ "${BASE##*/}" == extension-library ]]; then LOGROOT="$(dirname -- "$BASE")/logs"; fi
[[ -z "${ATGV_SERVER_LOG_ROOT:-}" || "$ATGV_SERVER_LOG_ROOT" == "$LOGROOT" ]] || fail 'Unexpected central log root.'
export npm_config_logs_max=0 NPM_CONFIG_LOGS_MAX=0
[[ ! -L "$LOGROOT" ]] || fail 'Unsafe logs directory.'
mkdir -p -- "$LOGROOT"
[[ -d "$LOGROOT" && -O "$LOGROOT" ]] || fail 'Logs directory must be owned by the runner.'
chmod 700 -- "$LOGROOT"
export ATGV_SERVER_LOG_ROOT="$LOGROOT"
log "Central logs: $LOGROOT"
# The pinned helper receives only allowlisted mode names.
run_module() {
    local module="$1" session rc=0
    fetch_script "$module"
    session=$(mktemp "$LOGROOT/server-$MODE-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX.log")
    # No connection secrets are inherited by local tests or filesystem cleanup.
    env -u GH_TOKEN -u GITHUB_TOKEN -u GITHUB_PAT -u GITHUB_USER_EMAIL -u ATLASSIAN_USER_EMAIL -u ATLASSIAN_API_TOKEN -u JIRA_API_TOKEN -u OPENAI_API_KEY -u CODEX_API_KEY -u GIT_CONFIG_COUNT -u GIT_CONFIG_KEY_0 -u GIT_CONFIG_VALUE_0 -u GIT_CONFIG_KEY_1 -u GIT_CONFIG_VALUE_1 bash "$FETCHED_SCRIPT" 2>&1 | tee "$session" || rc=$?
    printf '{"schema":1,"mode":"%s","revision":"%s","exit":%s,"log":"%s"}\n' "$MODE" "$revision" "$rc" "${session##*/}" > "$session.json"
    return "$rc"
}
reconcile_issues() {
    fetch_script server-log-issues.sh
    bash "$FETCHED_SCRIPT"
}
nightly_test_seconds() {
    python3 -c 'import datetime as d; n=d.datetime.now().astimezone(); print(max(0,int((n.replace(hour=6,minute=0,second=0,microsecond=0)-n).total_seconds())) if n.hour<6 else 0)'
}
case "$MODE" in
    health) run_module server-health.sh; exit $? ;;
    cleanup) run_module server-cleanup.sh; exit $? ;;
    issues) reconcile_issues; exit $? ;;
    headless|br)
        remaining=$(nightly_test_seconds) || fail 'Cannot determine nightly test window.'
        if (( remaining <= 20 )); then log 'TEST_WINDOW_CLOSED: smoke/import test deferred to 00:00–06:00 MYT.'; exit 0; fi
        # Fetch a verified module and cap its process group at the same nightly deadline.
        if [[ "$MODE" == headless ]]; then module=server-headless.sh; else module=server-br-upload.sh; fi
        fetch_script "$module"
        remaining=$(nightly_test_seconds) || fail 'Cannot determine nightly test window.'
        if (( remaining <= 20 )); then log 'TEST_WINDOW_CLOSED: smoke/import test deferred.'; exit 0; fi
        rc=0
        timeout --kill-after=15s "$((remaining-16))s" bash "$FETCHED_SCRIPT" || rc=$?
        if (( rc == 124 || rc == 137 )); then log 'TEST_WINDOW_CLOSED: smoke/import test interrupted; no success checkpoint.'; exit 0; fi
        if [[ "${ATGV_SERVER_REPORT_ISSUES:-1}" == 1 ]]; then reconcile_issues || warn 'Issue reconciliation deferred; logs retained.'; fi
        exit "$rc" ;;
esac
fetch_script build-atgv-release.sh
TEMP_SCRIPT="$FETCHED_SCRIPT"
bash "$TEMP_SCRIPT" --check || fail 'Embedded Python syntax validation failed.'
log "Validated builder at $revision"
# Exit 75 is reserved by the pinned builder for a verified repair push
# before any release publication. Retry once, never replay other errors.
run_builder_with_revalidation() {
    local rc=0 current expected actual file
    "$@" || rc=$?
    if (( rc != 75 )); then return "$rc"; fi
    current=$(git -C "$REPO" rev-parse --verify 'refs/remotes/origin/main^{commit}') || return 75
    for file in scripts/server-runner.sh scripts/build-atgv-release.sh scripts/server-build-full.sh scripts/server-build-package.sh; do
        expected=$(git -C "$REPO" rev-parse "$revision:$file") || return 75
        actual=$(git -C "$REPO" rev-parse "$current:$file") || return 75
        if [[ "$actual" != "$expected" ]]; then
            warn 'Build control scripts changed after repair; defer validation until next pinned launch.'
            return 75
        fi
    done
    log 'REPAIR_REVALIDATION: verified repair pushed; starting fresh VSIX and regression only inside the nightly window.'
    rc=0
    "$@" || rc=$?
    if (( rc == 75 )); then warn 'Further repair pushed; next scheduled session must validate it.'; fi
    return "$rc"
}

# Explicit build modes share the same release builder and locks.
if [[ "$MODE" == full || "$MODE" == package ]]; then
    fetch_script "server-build-$MODE.sh"
    wrapper="$FETCHED_SCRIPT"
    flock -u 8
    exec 8>&-
    cd -- "$BASE"
    export ATGV_SERVER_BUILDER="$TEMP_SCRIPT"
    # Release builder owns the redacted log and source receipt.
    rc=0
    run_builder_with_revalidation bash "$wrapper" || rc=$?
    if [[ "${ATGV_SERVER_REPORT_ISSUES:-1}" == 1 ]]; then reconcile_issues || warn 'Issue reconciliation deferred; logs retained.'; fi
    exit "$rc"
fi

# Scripts 2 and 3 prefer the pinned Git revision. Preserve previously configured
# trusted local siblings only when no corresponding tracked script exists.
optional_scripts=()
optional_names=()
for slot in 2 3; do
    var="ATGV_SCRIPT_$slot"
    name="${!var:-script-$slot.sh}"
    [[ "$name" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*\.sh$ && "$name" != run.sh && "$name" != server-runner.sh && "$name" != build-atgv-release.sh ]] || fail "Invalid or recursive Script $slot filename."
    [[ "$slot" != 3 || "$name" != "${optional_names[0]}" ]] || fail 'Duplicate optional script.'
    optional_names+=("$name")
    entry=$(git -C "$REPO" ls-tree "$revision" -- "scripts/$name") || fail "Cannot inspect Script $slot."
    if [[ -n "$entry" ]]; then
        fetch_script "$name"
        optional_scripts+=("$FETCHED_SCRIPT")
        log "Script $slot: using $name from $revision"
        continue
    fi
    path="$BASE/$name"
    [[ ! -L "$path" ]] || fail "Unsafe symlink for Script $slot."
    if [[ ! -e "$path" ]]; then
        [[ -z "${!var:-}" ]] || fail "Configured Script $slot missing: $name"
        log "Script $slot: not configured ($name absent); skipping."
        optional_scripts+=("")
        continue
    fi
    [[ -f "$path" && -r "$path" && -O "$path" ]] || fail "Script $slot must be a readable regular file owned by the cron user."
    bash -n "$path" || fail "Script $slot syntax validation failed."
    optional_scripts+=("$path")
    log "Script $slot: using existing local $name (not tracked on main)."
done
if [[ "$MODE" == check ]]; then
    for module in server-build-full.sh server-build-package.sh server-headless.sh server-br-upload.sh server-health.sh server-cleanup.sh server-log-issues.sh; do fetch_script "$module"; done
    log 'Check passed; module shell syntax and embedded builder checks passed. No pipeline executed.'
    exit 0
fi

# Release the legacy-lock probe so the builder may acquire its own lock; keep launcher lock throughout.
flock -u 8
exec 8>&-
cd -- "$BASE"
log '===== SCRIPT 1: ATGV release builder ====='
rc=0
ATGV_BUILD_MODE=auto run_builder_with_revalidation bash "$TEMP_SCRIPT" "$REPO" || rc=$?
if [[ "${ATGV_SERVER_REPORT_ISSUES:-1}" == 1 ]]; then reconcile_issues || warn 'Issue reconciliation deferred; logs retained.'; fi
if ((rc)); then log "Script 1 failed (exit $rc); subsequent scripts not run."; exit "$rc"; fi
log 'Script 1 completed successfully.'
for i in "${!optional_scripts[@]}"; do
    path="${optional_scripts[i]}"
    [[ -n "$path" ]] || continue
    remaining=$(nightly_test_seconds) || fail 'Cannot determine nightly test window.'
    if (( remaining <= 20 )); then log 'TEST_WINDOW_CLOSED: optional scripts deferred to avoid daytime tests.'; break; fi
    slot=$((i+2))
    log "===== SCRIPT $slot: ${optional_names[i]} ====="
    chmod +x -- "$path" || fail "Cannot make Script $slot executable."
    if timeout --kill-after=15s "$((remaining-16))s" bash "$path"; then log "Script $slot completed successfully."; else rc=$?; if (( rc == 124 || rc == 137 )); then log 'TEST_WINDOW_CLOSED: optional script interrupted; deferred.'; break; fi; log "Script $slot failed (exit $rc); subsequent scripts not run."; exit "$rc"; fi
done
log 'Pipeline completed successfully.'
