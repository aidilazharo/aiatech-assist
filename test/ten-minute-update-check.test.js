'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const runtime=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
const source=runtime.slice(runtime.indexOf('function scheduleSoftwareUpdates()'),runtime.indexOf('const aiRuntimeRoot='));
test('extension and Library release checks share a ten-minute timer, without overlap',async()=>{
 const calls=[],timers=[],cleared=[];
 const api=new Function('calls','timers','cleared',`
 let softwareUpdateTimer=null,softwareStartupTimer=null,softwareCheckBusy=false;
 const updatePreferences=()=>({autoCheckExtension:true,autoCheckLibrary:true});
 const checkSoftwareUpdates=async options=>calls.push(options);
 const setInterval=(tick,ms)=>{const timer={tick,ms,unref(){}};timers.push(timer);return timer;};
 const clearInterval=timer=>cleared.push(timer);
 const report=()=>{};
 ${source}
 return {scheduleSoftwareUpdates,setBusy:value=>softwareCheckBusy=value};
 `)(calls,timers,cleared);
 api.scheduleSoftwareUpdates();assert.equal(timers[0].ms,600000);
 timers[0].tick();assert.deepEqual(calls,[{prompt:true}]);
 api.setBusy(true);timers[0].tick();assert.equal(calls.length,1);
 api.setBusy(false);timers[0].tick();assert.equal(calls.length,2);
 api.scheduleSoftwareUpdates();assert.equal(cleared[0],timers[0]);assert.equal(timers[1].ms,600000);
 const check=runtime.slice(runtime.indexOf('async function checkSoftwareUpdates('),runtime.indexOf('function scheduleSoftwareUpdates()'));
 assert.match(check,/checkExtensionRelease\(\{interactive\}\)/);assert.match(check,/checkLibraryRelease\(\{interactive\}\)/);
});
