'use strict';
const { spawnSync } = require('node:child_process');
const {python} = require('./python-runtime');
const path = require('node:path');
const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const outputDir = process.env.ATGV_VSIX_OUTPUT_DIR || path.join(root, '..');
const target = path.resolve(outputDir, `${pkg.name}-${pkg.version}.vsix`);
for (const [stage, name, args] of [
    ['ui-theme-check', process.execPath, [path.join(__dirname, 'generate-ui-theme.js'), '--check']],
    ['package-vsix', 'python', [path.join(__dirname, 'package-vsix.py')]],
    ['verify-vsix', process.execPath, ['--require', path.join(root, 'test', 'local-network-only.js'), path.join(__dirname, 'verify-vsix.js'), target]],
    ['source-archive', process.execPath, [path.join(__dirname, 'build-source.js'), '--if-clean']]
]) {
    console.log('VSIX_STAGE_START: ' + stage);
    const result = name === 'python' ? python(args, { stdio: 'inherit' }) : spawnSync(name, args, { stdio: 'inherit' });
    if (result.error) {
        console.error('VSIX_STAGE_FAILED: ' + stage, result.error);
        process.exitCode = 1;
        break;
    }
    if (result.status !== 0) {
        console.error('VSIX_STAGE_FAILED: ' + stage + ' | exit=' + result.status + ' | signal=' + (result.signal || 'none'));
        process.exitCode = result.status || 1;
        break;
    }
    console.log('VSIX_STAGE_PASS: ' + stage);
}
