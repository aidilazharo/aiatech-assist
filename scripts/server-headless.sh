#!/usr/bin/env bash
set -euo pipefail
REPO="${ATGV_SERVER_REPO:?Run via run.sh}"
REV="${ATGV_SERVER_REVISION:?}"
exe="${ATGV_VSCODE_EXECUTABLE:-/usr/share/code/code}"
[[ -x "$exe" ]] || { echo 'Installed VS Code Electron executable not found.'; exit 2; }
work=$(mktemp -d /tmp/atgv-headless.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/source" "$work/workspace" "$work/profile" "$work/extensions" "$work/home" "$work/tmp"
git -C "$REPO" archive "$REV" -- . ':(exclude)release' ':(exclude)release/**' | tar -x -C "$work/source"
cat > "$work/host-test.cjs" <<'JS'
const assert=require('node:assert/strict');
const vscode=require('vscode');
exports.run=async()=>{
 const ext=vscode.extensions.getExtension('aia-my.atgv-aiatech-assist');
 assert.ok(ext,'ATGV extension must be registered');
 await ext.activate();
 assert.ok(ext.isActive,'ATGV extension must activate');
 const commands=await vscode.commands.getCommands(true);
 for(const command of ['start','restart','workspace','reset'])assert.ok(commands.includes('atgvAssist.'+command),'Missing command '+command);
 const db=new(require('node:sqlite').DatabaseSync)(':memory:');
 try{db.exec('CREATE TABLE probe(n); INSERT INTO probe VALUES(42)');assert.equal(db.prepare('SELECT n FROM probe').get().n,42);}finally{db.close();}
 console.log('ATGV_HOST_SMOKE_PASS');
};
JS
args=(--extensionDevelopmentPath="$work/source" --extensionTestsPath="$work/host-test.cjs" --user-data-dir="$work/profile" --extensions-dir="$work/extensions" --disable-gpu --disable-dev-shm-usage --disable-extensions --skip-welcome --skip-release-notes "$work/workspace")
clean=(env -i HOME="$work/home" TMPDIR="$work/tmp" PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 GIT_ALLOW_PROTOCOL=file GIT_TERMINAL_PROMPT=0)
# Never disable the sandbox merely because the build user is root.
if (( EUID == 0 )); then
  user="${ATGV_TEST_USER:-atgv-test}"
  [[ "$(id -u "$user" 2>/dev/null)" =~ ^[1-9][0-9]*$ ]] || { echo 'Create an unprivileged atgv-test account using the installer.'; exit 2; }
  chown -R "$user:$(id -gn "$user")" "$work"
  prefix=(runuser -u "$user" --)
else prefix=(); fi
timeout --kill-after=15s "${ATGV_HOST_TIMEOUT:-300}" "${prefix[@]}" "${clean[@]}" xvfb-run -a -s '-screen 0 1920x1080x24' "$exe" "${args[@]}" 2>&1 | tee "$work/host-output.log"
grep -Fxq 'ATGV_HOST_SMOKE_PASS' "$work/host-output.log" || { echo 'Missing actual extension-host pass marker.'; exit 1; }
echo 'PASS actual extension-host activation, command registration and SQLite; not full UI acceptance.'
