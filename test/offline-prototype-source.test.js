'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const source = require('../src/offline-prototype-source');
const git = (root, ...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'atgv-prototype-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.name', 'Fixture');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  await fs.writeFile(path.join(root, 'app.txt'), 'main');
  git(root, 'add', '.'); git(root, 'commit', '-m', 'baseline');
  return root;
}
test('does not substitute main when development is missing', async t => {
  const root = await fixture(t);
  await assert.rejects(source.select(root), /Development branch is unavailable/);
});
test('offline source ignores current branch and dirty files', async t => {
  const root = await fixture(t);
  git(root, 'branch', 'development');
  const sha = git(root, 'rev-parse', 'development');
  await fs.writeFile(path.join(root, 'app.txt'), 'dirty');
  const result = await source.select(root);
  assert.equal(result.sha, sha); assert.equal(result.stale, true);
  assert.equal(git(root, 'branch', '--show-current'), 'main');
  assert.equal(await fs.readFile(path.join(root, 'app.txt'), 'utf8'), 'dirty');
  assert.equal(source.fingerprint(result), source.fingerprint({...result, stale: false}));
  assert.notEqual(source.fingerprint(result), source.fingerprint(result, 'new config'));
});
test('fetch refreshes only development tracking ref and leaves checkout untouched', async t => {
  const remote = await fixture(t), root = await fixture(t);
  git(remote, 'checkout', '-b', 'development');
  await fs.writeFile(path.join(remote, 'app.txt'), 'remote development');
  git(remote, 'commit', '-am', 'development');
  git(root, 'remote', 'add', 'origin', remote);
  const result = await source.select(root, {online: true});
  assert.equal(result.sha, git(remote, 'rev-parse', 'development'));
  assert.equal(result.remoteVerified, true);
  assert.equal(git(root, 'branch', '--show-current'), 'main');
  assert.equal(await fs.readFile(path.join(root, 'app.txt'), 'utf8'), 'main');
});
test('failed fetch retains locally known development with stale warning', async t => {
  const root = await fixture(t);
  git(root, 'branch', 'development');
  const result = await source.select(root, {online: true});
  assert.equal(result.sha, git(root, 'rev-parse', 'development'));
  assert.equal(result.remoteVerified, false);
  assert.equal(result.stale, true);
});
