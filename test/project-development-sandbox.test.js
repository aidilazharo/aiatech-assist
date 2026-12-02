'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const sandbox=require('../src/project-development-sandbox');
test('release source excludes runtime, credentials and dependencies',()=>{
 for(const file of ['frontend/src/App.tsx','backend/src/server.ts','atgv-preview/mock-services.mjs','package-lock.json'])assert.equal(sandbox.releaseSource(file),true);
 for(const file of ['.git/config','.env.local','node_modules/foo','logs/run.log','backend/data.sqlite','frontend/dist/app.js','../outside'])assert.equal(sandbox.releaseSource(file),false);
});
