'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
const extract=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
function harness({pending=false,offline=false}={}){
 const calls={reads:0,replays:0,remembered:0};
 const cache={load:async()=>({pending:pending?[{status:'pending'}]:[]}),reconcile:async({fetchSnapshot})=>{calls.replays++;await fetchSnapshot();return {synchronized:1,conflicts:0};},remember:async s=>{calls.remembered++;return s;},snapshot:async()=>({cached:true})};
 class Client{async list(){calls.reads++;return {scope:'jira-confluence',me:'test',documents:[]};}}
 const ctx={current:()=>{assert.equal(offline,false);return {project:{id:'test'},config:{}};},JiraConfluenceCoordination:Client,getAtlassianToken:async()=>'',offlineOwnershipCache:()=>cache,report:()=>{},isConnectivityFailure:()=>false,openingOffline:offline,ownershipOfflineUntil:0};
 return {api:vm.runInNewContext(extract('async function sharedOwnershipOnline(','async function performOwnershipAction(')+'\n({sharedOwnershipSnapshot,sharedOwnershipOnline})',ctx),calls};
}
test('normal ownership refresh reads the registry once and preserves pending replay',async()=>{
 for(const pending of [false,true]){
  const {api,calls}=harness({pending});
  await api.sharedOwnershipSnapshot({force:true});
  assert.equal(calls.reads,pending?2:1);assert.equal(calls.replays,pending?1:0);assert.equal(calls.remembered,1);
 }
});
test('offline force refresh serves cached ownership without remote work',async()=>{
 const {api,calls}=harness({offline:true,pending:true});
 const value=await api.sharedOwnershipSnapshot({force:true});
 assert.equal(value.cached,true);assert.equal(value.offline,true);assert.equal(calls.reads,0);assert.equal(calls.replays,0);
});
test('AI pull, generation and scheduled generation stay offline',async()=>{
 const api=vm.runInNewContext(extract('async function aiPull(','async function aiSchedule(')+'\n({aiPull,aiRunOnce})',{activeProject:{id:'test'},openingOffline:true,aiServiceBusy:false});
 await api.aiPull();assert.equal((await api.aiRunOnce()).status,'offline');
 assert.match(source,/if\(!openingOffline&&!aiServiceBusy\)aiRunOnce\(/);
});
