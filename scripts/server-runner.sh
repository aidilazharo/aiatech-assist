#!/usr/bin/env bash
# ATGV server health check and sequential script runner. Install outside Git checkouts.
set -euo pipefail
umask 077
export GIT_TERMINAL_PROMPT=0
export PATH="${HOME:-/nonexistent}/.local/bin:${HOME:-/nonexistent}/.npm-global/bin:${HOME:-/nonexistent}/bin:${PATH:-/usr/local/bin:/usr/bin:/bin}:/usr/local/bin:/usr/bin:/bin"
BASE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
REPO="$BASE/aiatech-assist"
EXPECTED='aidilazharo/aiatech-assist'
MODE=run
case "${1:-}" in
    '') ;;
    --check) MODE=check ;;
    --health-only) MODE=health ;;
    *) printf 'Usage: %s [--check|--health-only]\n' "$0" >&2; exit 2 ;;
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
    if [[ -f /opt/atgv-vscode-test/node_modules/@vscode/test-electron/package.json ]]; then log 'VS Code Electron test tooling: installed'; else warn 'VS Code Electron test tooling not found in default path.'; fi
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
health_check
[[ "$MODE" != health ]] || exit 0
BUILD_LOCK="$BASE/.atgv-release.lock"
[[ ! -L "$BUILD_LOCK" && ( ! -e "$BUILD_LOCK" || ( -f "$BUILD_LOCK" && -O "$BUILD_LOCK" ) ) ]] || fail 'Unsafe release lock.'
exec 8>>"$BUILD_LOCK"
if ! flock -n 8; then log 'Existing build running; skipped.'; exit 0; fi

# Verify the exact dedicated source checkout and origin before retrieving executable code.
[[ -d "$REPO" && ! -L "$REPO" ]] || fail "Missing or unsafe checkout: $REPO"
root="$(git -C "$REPO" rev-parse --show-toplevel)" || fail 'Invalid extension checkout.'
[[ "$(cd -- "$root" && pwd -P)" == "$REPO" ]] || fail 'Extension checkout is not a Git root.'
if git -C "$BASE" rev-parse --is-inside-work-tree >/dev/null 2>&1; then fail 'Install run.sh and server-runner.sh outside all Git checkouts.'; fi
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
fetch_script build-atgv-release.sh
TEMP_SCRIPT="$FETCHED_SCRIPT"
bash "$TEMP_SCRIPT" --check || fail 'Embedded Python syntax validation failed.'
log "Validated builder at $revision"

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
if [[ "$MODE" == check ]]; then log 'Check passed; no pipeline scripts executed.'; exit 0; fi

# Release the legacy-lock probe so the builder may acquire its own lock; keep launcher lock throughout.
flock -u 8
exec 8>&-
cd -- "$BASE"
log '===== SCRIPT 1: ATGV release builder ====='
if bash "$TEMP_SCRIPT" "$REPO"; then log 'Script 1 completed successfully.'; else rc=$?; log "Script 1 failed (exit $rc); subsequent scripts not run."; exit "$rc"; fi
for i in "${!optional_scripts[@]}"; do
    path="${optional_scripts[i]}"
    [[ -n "$path" ]] || continue
    slot=$((i+2))
    log "===== SCRIPT $slot: ${optional_names[i]} ====="
    chmod +x -- "$path" || fail "Cannot make Script $slot executable."
    if bash "$path"; then log "Script $slot completed successfully."; else rc=$?; log "Script $slot failed (exit $rc); subsequent scripts not run."; exit "$rc"; fi
done
log 'Pipeline completed successfully.'
