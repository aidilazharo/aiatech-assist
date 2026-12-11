'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const dev=require('../src/dev-workspace');
const pkg=require('../package.json');
test('Dev Workspace command is contributed and activated',()=>{
  assert.ok(pkg.contributes.commands.some(x=>x.command==='atgvAssist.devWorkspace'&&x.title==='ATGV: Dev Workspace'));
  assert.ok(pkg.activationEvents.includes('onCommand:atgvAssist.devWorkspace'));
});
test('Dev Workspace only allows fixed runner arguments',()=>{
  assert.deepEqual(dev.argumentsFor('jira'),['--check-jira']);
  assert.deepEqual(dev.argumentsFor('access'),['--check-access']);
  assert.deepEqual(dev.argumentsFor('develop'),[]);
  assert.deepEqual(dev.argumentsFor('status'),['--status']);
  assert.throws(()=>dev.argumentsFor('--arbitrary'));
  assert.throws(()=>dev.argumentsFor('constructor'));
  assert.throws(()=>dev.argumentsFor('develop; rm -rf /'));
});
test('Dev Workspace renders PR-open separately from merged and parses access checks',()=>{
  const br={epic:'TC-100',ticket:'TC-101',account:'DEV1',status:'pr-open',pr_number:42,commit_sha:'abc'};
  const row=dev.parseStatus(JSON.stringify(br));
  assert.equal(row.branch,'BR/TC-101');assert.equal(row.pr,42);assert.equal(row.status,'pr-open');
  assert.equal(dev.parseStatus(JSON.stringify({...br,status:'merged'})).status,'merged');
  assert.equal(dev.parseStatus(JSON.stringify({check_name:'jira.authentication',result:'PASS'})).kind,'check');
  assert.equal(dev.parseStatus('not JSON'),null);
  assert.equal(dev.parseStatus(JSON.stringify({ticket:'../escape'})),null);
});
test('Dev Workspace output redaction and restrictive CSP',()=>{
  assert.equal(dev.clean('github_pat_sample123'),'[REDACTED]');
  assert.equal(dev.clean('ghp_sample123'),'[REDACTED]');
  const page=dev.html();
  assert.match(page,/default-src 'none'/);
  assert.match(page,/script-src 'nonce-/);
  assert.match(page,/textContent/);
  assert.doesNotMatch(page,/innerHTML\s*=/);
  assert.match(page,/Dev Workspace/);
});
