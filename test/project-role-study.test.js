'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('role work gates include committed repository and artifact study',()=>{
 const runtime=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 assert.match(runtime,/async function studyProjectBeforeRoleWork/);
 assert.match(runtime,/await studyProjectBeforeRoleWork\(projectId,roleId\)/);
 assert.match(runtime,/if\(!baDocument&&!lightweight&&studied\?\.epoch===activationEpoch/);
 assert.match(runtime,/studied\.result\.context/);
});
