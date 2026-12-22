'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {confirmEmptyProject}=require('../src/jira-project-inventory');
const site='https://example.atlassian.net',key='TC';
const config={get:k=>({'jira.baseUrl':site,'jira.projectKey':key,'jira.email':'ba@example.invalid'})[k]||''};
const auth={config,token:'fixture',projectKey:key,accountId:'signed-in'};
const permission={permissions:{BROWSE_PROJECTS:{havePermission:true}}};
test('only an authenticated terminal empty Jira result permits cache replacement',async()=>{
 const variants=[{issues:[],isLast:true},{issues:[],isLast:false},{issues:[],nextPageToken:'more',isLast:true},
  {issues:[{key:'OTHER-100'}],isLast:true},{issues:[]},{}];
 for(const [i,result] of variants.entries()){
  const requests=[];
  const answer=await confirmEmptyProject({...auth,request:async (url,opts)=>{
   requests.push(url);
   if(url.includes('/mypermissions'))return permission;
   if(url.includes('/project/'))return {key,id:'123'};
   assert.equal(url,site+'/rest/api/3/search/jql');
   assert.equal(opts.method,'POST');assert.equal(opts.data.maxResults,1);
   assert.equal(opts.data.jql,'project = "TC"');
   return result;
  }});
  assert.equal(answer,i===0);
  assert.equal(requests.length,3);
 }
 for(const wrong of [{key:'OTHER',id:'123'},{key,id:''}]){
  assert.equal(await confirmEmptyProject({...auth,request:async url=>url.includes('mypermissions')?permission:wrong}),false);
 }
 assert.equal(await confirmEmptyProject({...auth,request:async url=>url.includes('mypermissions')?{permissions:{}}:{key,id:'123'}}),false);
 assert.equal(await confirmEmptyProject({...auth,shouldContinue:()=>false,request:()=>assert.fail('cancelled')}),false);
});
test('real BA search handler replaces a stale projection only for confirmed empty inventory',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const start=source.indexOf("case 'searchProjectJiraInventory':");
 assert.ok(start>=0);
 const end=source.indexOf("case 'openAtgvAi':",start);
 const actual=source.slice(start,end);
 const run=async (confirmed,owned=null,roleId='business-analyst')=>{
  const cached={value:{items:[{key:'TC-1234'},{key:'TC-1233'}],visibilityVerified:true},age:10};
  const events=[],writes=[],raw=[],network=[];
  const context={msg:{command:'searchProjectJiraInventory',projectId:'fixture-project',requestId:1,roleId},
   activeProject:{id:'fixture-project'},openingFlow:{phase:'open'},activationEpoch:1,jiraInventoryCurrentRequest:0,
   openingOffline:false,registry:{fileFor:()=>'/fixture/project.json'},Date,require,getRoleSettings:async()=>({enabled:['business-analyst']}),
   requireOpened(){},requireOnline(){},effectiveConfig:()=>config,getAtlassianToken:async()=>auth.token,
   validProjectKey:k=>k,baseAtlassian:()=>site,report(){},pmLatestSnapshot:{items:cached.value.items},
   dashboard:{webview:{postMessage:async m=>events.push(m)}},
   projectReadCache:{binding:()=> 'bound',read:()=>cached,save:(_r,_p,row)=>writes.push(row)},
   requestJson:async()=>({accountId:'signed-in'}),
   sharedBRVisibility:async()=>{throw Error('Shared BR visibility inventory incomplete; refresh before processing.');},
   jiraProjectInventory:{confirmEmptyProject:async opts=>{network.push(opts);return confirmed;},readOwnedPublished:async opts=>{await opts.assertBinding();return owned;},
    scanProject:()=>assert.fail('no rows should be fetched for display without visibility')},
   jiraLocalStore:{clearEmptyProjectIssues:(_r,_p,scope)=>raw.push(scope)}};
  await vm.runInNewContext("(async()=>{switch(msg.command){"+actual+"}})()",context);
  assert.equal(events[0].type,'jiraInventoryCached');
  if(owned&&roleId==='business-analyst'){
   assert.equal(network.length,0);
   assert.equal(events.at(-1).type,'jiraInventoryCompleted');
   assert.match(events.at(-1).limitedScope,/only your verified published BR/);
   assert.equal(events.at(-1).items[0].key,'TC-77');
   assert.equal(writes.length,0);assert.equal(raw.length,0);assert.equal(context.pmLatestSnapshot,null);
   return;
  }
  assert.equal(network[0].accountId,'signed-in');
  if(confirmed){
   assert.deepEqual(JSON.parse(JSON.stringify(events.at(-1).items)),[]);
   assert.equal(events.at(-1).type,'jiraInventoryCompleted');assert.equal(events.at(-1).count,0);
   assert.deepEqual(writes.map(x=>x.scope),['ba-jira-inventory','shared-jira-inventory']);
   assert.ok(writes.every(x=>x.value.items.length===0&&x.binding==='bound'));
   assert.equal(raw.length,1);assert.equal(raw[0].projectKey,'TC');assert.equal(context.pmLatestSnapshot,null);
  }else{
   assert.equal(events.at(-1).type,'jiraInventoryError');
   assert.match(events.at(-1).message,/shared BR visibility could not be verified/);
   assert.match(events.at(-1).message,/Jira itself may still be connected/);
   assert.deepEqual(writes,[]);assert.deepEqual(raw,[]);
  }
 };
 await run(true);await run(false);
 const own={items:[{key:'TC-77',verifiedOwnedPublication:true}],sourceDocuments:{},notFound:0,unavailable:0};
 await run(true,own); // even an apparently empty index cannot override directly verified results
 await run(false,own,'project-manager'); // never expose the BA-only exception to other roles

});
