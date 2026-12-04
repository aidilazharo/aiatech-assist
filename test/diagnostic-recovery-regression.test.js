'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
test('Windows ownership cache retries the same rename without deleting the prior snapshot',async()=>{
 const source=read('src/offline-atlassian-ownership.js');
 const start=source.indexOf('async function renameCacheWithRetry('),end=source.indexOf('\nfunction isConnectivityFailure',start);
 const retry=vm.runInNewContext(source.slice(start,end)+'\nrenameCacheWithRetry');
 const calls=[],delays=[];
 await retry('temp','cache',{rename:async(a,b)=>{calls.push([a,b]);if(calls.length<3)throw Object.assign(Error('locked'),{code:'EPERM'});},delay:async ms=>delays.push(ms)});
 assert.deepEqual(calls,[['temp','cache'],['temp','cache'],['temp','cache']]);assert.deepEqual(delays,[80,180]);
 let attempts=0;await assert.rejects(retry('temp','cache',{rename:async()=>{attempts++;throw Object.assign(Error('missing'),{code:'ENOENT'});},delay:async()=>{}}),{code:'ENOENT'});assert.equal(attempts,1);
});
test('BA recovery journal and one-item recovery are visible outside locked sections',()=>{
 const source=read('media/start.js');
 assert.match(source,/action\('journal-view',actions\);action\('legacy-recovery',actions\)/);
 assert.doesNotMatch(source,/action\('legacy-recovery',jiraActions\)/);
});
test('UI revision conflict returns the current record and does not overwrite approved designs',()=>{
 const host=read('src/lib/runtime/extension-runtime.js'),ui=read('media/start.js');
 assert.match(host,/value:prior,revisionConflict:true/);
 assert.match(ui,/if\(m\.revisionConflict\)/);
 assert.match(ui,/uxPipeline=m\.value;uxPipelineBusy=false/);
});
