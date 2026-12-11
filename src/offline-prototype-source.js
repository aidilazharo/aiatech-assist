'use strict';
// Integrated application preview source, independent of BR and role state.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const exec = promisify(execFile);
const BRANCH = 'development';
const LOCAL = 'refs/heads/development';
const REMOTE = 'refs/remotes/origin/development';
async function git(root, ...args) {
  return (await exec('git', args, {cwd: root, windowsHide: true, timeout: 45000,
    maxBuffer: 1024 * 1024, env: {...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never'}})).stdout.trim();
}
async function revision(root, ref, run) {
  const sha = await run(root, 'rev-parse', '--verify', ref + '^{commit}').catch(() => '');
  if (sha && !/^[a-f0-9]{40,64}$/.test(sha)) throw Error('Invalid development revision.');
  return sha;
}
async function select(root, {online = false, run = git} = {}) {
  const actual = await fs.realpath(root);
  if (await fs.realpath(await run(actual, 'rev-parse', '--show-toplevel')) !== actual)
    throw Error('Select the exact project repository root.');
  let remoteVerified = false;
  if (online) {
    try {
      await run(actual, 'fetch', '--no-tags', 'origin', '+' + LOCAL + ':' + REMOTE);
      remoteVerified = true;
    } catch { /* No credential or remote error output is stored. */ }
  }
  const local = await revision(actual, LOCAL, run), remote = await revision(actual, REMOTE, run);
  if (!local && !remote) throw Error('Development branch is unavailable. Fetch or create development; no other branch will be used.');
  let sha = remote || local;
  if (!remoteVerified && local && remote && local !== remote) {
    // Offline only: use a provably newer local development commit; if history
    // diverges prefer the last known integrated remote revision.
    if (await run(actual, 'merge-base', '--is-ancestor', remote, local).then(() => true, () => false)) sha = local;
  }
  return {root: actual, branch: BRANCH, sha, remoteVerified, stale: !remoteVerified};
}
function fingerprint(source, configuration = '') {
  if (source?.branch !== BRANCH || !/^[a-f0-9]{40,64}$/.test(source.sha || '')) throw Error('Invalid prototype source.');
  return crypto.createHash('sha256').update(JSON.stringify([1, source.branch, source.sha, configuration])).digest('hex');
}
module.exports = {select, fingerprint};
