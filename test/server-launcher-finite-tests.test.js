'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const cp=require('node:child_process');
const s=fs.readFileSync(path.join(__dirname,'../scripts/run.sh'),'utf8');
test('scheduled sibling checks are finite and do not invoke development servers',()=>{
 const fn=s.slice(s.indexOf('run_project(){'),s.indexOf('check_project(){'));
 assert.ok(fn.includes('timeout --kill-after=15s 1800s bash -s'));
 assert.ok(fn.includes('9>&-'));
 assert.doesNotMatch(fn,/server-runner\.sh|http\.server|vite (dev|preview)|php -S|npm (start|run dev)/);
 for(const command of ['php "$test"','python3 scripts/validate_site.py','npm test','npm run build'])assert.ok(fn.includes(command),command);
 assert.ok(s.includes("--run-projects|--test-projects) action=run"));
 assert.ok(s.includes('check_project "$name" "$action" || project_rc=1'));
 assert.ok(s.indexOf('check_project "$name" "$action" || project_rc=1')<s.indexOf('Runner updated from $revision'));
});
test('launcher and embedded test shell parse on Linux', {skip:process.platform==='win32'},()=>{
 const full=cp.spawnSync('bash',['-n'],{input:s,encoding:'utf8'});
 assert.equal(full.status,0,full.stderr||String(full.error||''));
 const embedded=s.split("<<'PROJECT_TESTS'")[1].split('\n').slice(1).join('\n').split('\nPROJECT_TESTS')[0];
 const check=cp.spawnSync('bash',['-n'],{input:embedded,encoding:'utf8'});
 assert.equal(check.status,0,check.stderr||String(check.error||''));
});

test('required module maintenance is daily, bounded and does not perform broad system upgrades',()=>{
 const fn=s.slice(s.indexOf('maintain_modules(){'),s.indexOf('# Load dotenv'));
 assert.ok(fn.includes('TZ=Asia/Kuala_Lumpur date +%F'));
 assert.ok(fn.includes('apt-get -o DPkg::Lock::Timeout=30 install -y --no-remove --no-install-recommends'));
 assert.ok(fn.includes('php-cli php-mysql'));
 assert.ok(fn.includes('"npm@$npm_major" @openai/codex@latest'));
 assert.ok(fn.includes('timeout --kill-after=15s 600s'));
 assert.ok(fn.includes('mv -T -- "$stage" "$managed"'));
 assert.ok(fn.includes('module maintenance incomplete; continue independent tests/build'));
 assert.doesNotMatch(fn,/apt-get\s+(?:upgrade|dist-upgrade|autoremove)|\bnpm update\b/);
 assert.ok(s.includes('project_rc=$module_rc'));
});
