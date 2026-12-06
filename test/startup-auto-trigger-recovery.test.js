'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const ui=read('media/start.js');
const segment=(a,b)=>{const i=ui.indexOf(a),j=ui.indexOf(b,i);assert.ok(i>=0&&j>i);return ui.slice(i,j);};
function fixture(){
 const nodes=new Map(),sent=[],timers=new Map();let serial=0;
 const $=id=>{if(!nodes.has(id))nodes.set(id,{classList:{toggle(){}},disabled:false});return nodes.get(id);};
 const window={setTimeout(fn,ms){timers.set(++serial,{fn,ms});return serial;},clearTimeout(id){timers.delete(id);}};
 const api=new Function('$','window','send',[
 "let startupPrereqRequested=false,startupScanComplete=false,startupStackData=null;",
 "function startupScanPercent(p,m){$('percent').value=p;$('message').textContent=m;}function renderStartupScanPlaceholders(){}function renderStartupCopilotReadiness(){}function setStartupInstallFeedback(){}function renderStartupPage(){}",
 segment('function requestStartupReadiness(){','function requestStartupProceed(){'),
 "return {requestStartupReadiness,armStartupReadinessWatchdog,clearStartupReadinessWatchdog};"
 ].join('\n'))($,window,(command,extra)=>sent.push({command,...extra}));
 return {api,$,sent,timers,tick(ms){const entry=[...timers].find(([,t])=>t.ms===ms);assert.ok(entry,'timer '+ms);timers.delete(entry[0]);entry[1].fn();}};
}
test('startup controller initiates readiness without waiting for host hydration',()=>{
 const f=fixture();
 const boot=segment('// The controller is ready to receive progress now.','let activePrerequisiteRequest');
 new Function('queueMicrotask','requestStartupReadiness','let startupSetupRequired=true,startupPage=0,workspaceOpened=false,gateBusy=false;'+boot)(fn=>fn(),f.api.requestStartupReadiness);
 f.api.requestStartupReadiness();
 assert.deepEqual(f.sent,[{command:'startupReadiness'}]);
});
test('missing response retries once and then exposes a terminal failure and rerun',()=>{
 const f=fixture();f.api.requestStartupReadiness();f.tick(10000);
 assert.equal(f.sent.length,2);f.tick(10000);
 assert.equal(f.sent.length,2);assert.equal(f.$('startupRefresh').disabled,false);
 assert.equal(f.$('percent').value,100);assert.match(f.$('startupToolMessage').textContent,/did not respond/);
 assert.equal(f.timers.size,0);
});
test('host progress cancels the short retry and terminal result clears the watchdog',()=>{
 const f=fixture();f.api.requestStartupReadiness();f.api.armStartupReadinessWatchdog(true);
 assert.deepEqual([...f.timers.values()].map(t=>t.ms),[120000]);
 f.api.clearStartupReadinessWatchdog();assert.equal(f.timers.size,0);assert.equal(f.sent.length,1);
});
test('unavailable or hanging catalog cannot block local prerequisite results',async()=>{
 const readiness=require('../src/lib/startup-readiness');
 const result=await readiness.check({toolIds:['node'],runner:async()=>({stdout:'v24.0.0'}),loadCatalog:()=>new Promise(()=>{}),catalogTimeoutMs:10});
 assert.equal(result.tools.node.installed,true);assert.equal(result.catalog.available,false);assert.match(result.catalog.error,/timed out/);
});
