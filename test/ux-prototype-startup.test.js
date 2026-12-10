'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {ensureRepository}=require('../src/ux-prototype-startup');
function fixture(){
 const root='/saved',sha='a'.repeat(40),branch='main',project={techStackId:'custom',techStackPrepared:{root,sha,branch},techStackCustomPreview:{relative:'frontend'}};
 let local={running:false},source={running:false},calls=[];
 const entry={running:true,mockPreview:true,head:sha,cwd:root+'/frontend',pid:23};
 const driver={repository:async()=>({root,sha,branch,clean:true}),localLogs:()=>local,architectSourceLogs:()=>source,retainArchitectSource:()=>{calls.push('retain');source=local;local={running:false};return source;},stopLocal:async()=>{calls.push('stop');local={running:false};}};
 const custom={scan:async()=>({sha,branch,clean:true,targets:[{relative:'frontend',runnable:true,mockable:true,role:'frontend',previewUrl:'http://127.0.0.1:5173/'}]}),run:async(root,opts)=>{assert.equal(opts.sha,sha);assert.equal(opts.mock,true);assert.equal(opts.mockDatabase,true);calls.push('start');local=entry;}};
 return {args:{project,driver,custom,gate:{repositoryVerified:()=>true,developerAllowed:()=>true,sameSavedRevision:(_p,r)=>r.sha===sha&&r.branch===branch},inside:(root,cwd)=>cwd.startsWith(root+'/'),verify:async()=>calls.push('verify')},calls,entry,setLocal:v=>local=v,setSource:v=>source=v};
}
test('cold UI/UX restart starts and retains saved repository before output startup',async()=>{
 const f=fixture();assert.equal((await ensureRepository(f.args)).pid,23);assert.deepEqual(f.calls,['start','verify','retain']);
 await ensureRepository(f.args);assert.deepEqual(f.calls,['start','verify','retain','verify']);
});
test('UI/UX restart never stops unrelated running applications or runs dirty source',async()=>{
 const f=fixture();f.setLocal({running:true,cwd:'/other'});await assert.rejects(ensureRepository(f.args),/Another managed/);assert.deepEqual(f.calls,[]);
 f.setLocal({running:false});f.args.driver.repository=async()=>({clean:false});await assert.rejects(ensureRepository(f.args),/source preserved/);assert.deepEqual(f.calls,[]);
});
test('failed health check stops only the newly started matching process',async()=>{
 const f=fixture();f.args.verify=async()=>{throw Error('health failure');};await assert.rejects(ensureRepository(f.args),/health failure/);assert.deepEqual(f.calls,['start','stop']);
});
test('host recovers repository before output pair without rebuilding',()=>{
 const host=require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const body=host.slice(host.indexOf('async function ensureUxNativePrototype('),host.indexOf('async function verifyArchitectApplication('));
 assert.ok(body.indexOf('ensureRepository(')>=0);assert.ok(body.indexOf('ensureRepository(')<body.indexOf('startArchitectOutputPair('));
 assert.match(body,/openBrowser:false,allowRebuild:false/);
});
