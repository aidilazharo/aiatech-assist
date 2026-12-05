#!/usr/bin/env bash
set -euo pipefail
BASE="${ATGV_SERVER_BASE:?Run via run.sh}"
rc=0
echo '=== Server health ==='
uname -srm
if [[ -r /etc/os-release ]]; then grep '^PRETTY_NAME=' /etc/os-release || true; fi
free -h || true
df -hP -- "$BASE" /tmp
df -iP -- "$BASE" /tmp
echo "CPU count: $(getconf _NPROCESSORS_ONLN)"
awk '/^MemAvailable:/{if($2<524288)print "WARNING: Less than 512 MiB available RAM."} /^SwapTotal:/{if(!$2)print "WARNING: No swap configured."}' /proc/meminfo
for tool in git node npm python3 gh code Xvfb xvfb-run xauth flock timeout; do
  if command -v "$tool" >/dev/null; then echo "PASS tool: $tool"; else echo "MISSING tool: $tool"; rc=1; fi
done
node --version || rc=1
npm --version || rc=1
if node -e 'const [a,b]=process.versions.node.split(".").map(Number);if(a<22||(a===22&&b<13))process.exit(1);const d=new(require("node:sqlite").DatabaseSync)(":memory:");d.exec("CREATE TABLE t(x); INSERT INTO t VALUES(42)");if(d.prepare("SELECT x FROM t").get().x!==42)process.exit(1);d.close()'; then echo 'PASS Node SQLite'; else rc=1; fi
if timeout 15s xvfb-run -a -s '-screen 0 1920x1080x24' true; then echo 'PASS Xvfb'; else rc=1; fi
profile=$(mktemp -d "$BASE/.atgv-health.XXXXXXXX")
trap 'rm -rf -- "$profile"' EXIT
args=(--user-data-dir="$profile")
if (( EUID == 0 )); then args+=(--no-sandbox); fi
if timeout 15s code "${args[@]}" --version; then echo 'PASS VS Code CLI'; else rc=1; fi
for repo in aiatech-assist tech-stacks-skills; do
  dir="$BASE/$repo"
  if [[ -d "$dir" && ! -L "$dir" ]] && [[ "$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null)" == "$dir" ]]; then
    echo "Repository $repo: $(git -C "$dir" rev-parse HEAD)"
    git -C "$dir" fsck --connectivity-only --no-dangling >/dev/null 2>&1 && echo 'PASS Git connectivity' || rc=1
    echo "Tracked files: $(git -C "$dir" ls-files | wc -l); local changes: $(git -C "$dir" status --porcelain | wc -l)"
    if [[ -f "$dir/package.json" ]]; then (cd "$dir" && npm ls --depth=0 >/dev/null 2>&1) && echo 'PASS npm dependencies' || { echo 'CHECK npm dependencies'; rc=1; }; fi
  else echo "MISSING repository: $repo"; rc=1; fi
done
for dir in "$BASE/node_modules" "$BASE/package.json" "$BASE/package-lock.json" "$BASE/aiatech-assist/dist" "${ATGV_SERVER_LOG_ROOT:?Run via run.sh}" "$HOME/node_modules" "$HOME/package.json" "$HOME/package-lock.json"; do
  if [[ -e "$dir" && ! -L "$dir" ]]; then du -sh -- "$dir" 2>/dev/null || true; fi
done
echo 'Cleanup candidates only: parent npm folders, old generated artifacts and logs. No deletion performed.'
if [[ -f "$BASE/test-tools"/node_modules/@vscode/test-electron/package.json ]]; then echo 'PASS optional extension-host test module'; else echo 'OPTIONAL test-electron module not found; direct host smoke uses VS Code executable.'; fi
if [[ -f "$BASE/test-tools"/node_modules/playwright/package.json ]]; then echo 'PASS optional Playwright module'; else echo 'OPTIONAL Playwright not installed.'; fi
exit "$rc"
