'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('SA uses independently tracked source and output processes and a live dual approval guard',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/developer-git.js'),'utf8');
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 assert.match(source,/function retainArchitectSource/);
 assert.match(source,/function stopArchitectSource/);
 assert.match(host,/async function requireArchitectPairLive/);
 assert.match(host,/await startArchitectOutputPair\(projectId\)/);
 assert.match(host,/Prototype must use a separate port/);
});
