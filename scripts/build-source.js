'use strict';
const path = require('node:path');
const { python } = require('./python-runtime');

// Runs the source ZIP builder with the same cross-platform Python launcher as VSIX packaging.
const result = python([path.join(__dirname, 'package-source.py'), ...process.argv.slice(2)], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status === 0 ? 0 : (result.status || 1);
