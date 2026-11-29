'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const guard=require('../src/ba-legacy-number-guard'),ledger=require('../src/ba-shared-number-ledger');
const jiraSite='https://demo.atlassian.net',jiraProjectId='101',projectScope=ledger.scope(jiraSite,jiraProjectId);
const items=[{path:'BR-021',kind:'Epic',action:'create'},{path:'BR-021/story',kind:'Story',action:'create'},{path:'BR-001',kind:'Epic',action:'update'}];
const markerFor=()=> 'atgv-'+'a'.repeat(24);
test('guard reserves only new Epic identities; missing registry stays legacy-only',async()=>{
 const args={items,markerFor,jiraSite,jiraProjectId,spaceId:'2',listPages:async()=>[],readPage:async()=>{throw Error('unexpected read');},updatePage:async()=>{throw Error('unexpected write');},identity:async()=>({me:'a',scope:'jira-confluence'}),actor:'a'};
 assert.deepEqual(await guard.protect(args),{mode:'legacy-only'});
 assert.equal(guard.claimsFor(items,markerFor).length,1);
 assert.deepEqual(await guard.protect({...args,items:items.slice(1)}),{mode:'no-new-epics'});
 let page={id:'1',spaceId:'2',status:'current',title:ledger.titleFor(projectScope),version:{number:1},body:{storage:{value:ledger.encode(ledger.blank(projectScope,20))}}};
 const live={...args,listPages:async()=>[page],readPage:async()=>structuredClone(page),updatePage:async({version,bodyHtml})=>{
  assert.equal(version,page.version.number);page.version.number++;page.body.storage.value=bodyHtml;
 }};
 assert.equal((await guard.protect(live)).mode,'shared');
 assert.equal(page.version.number,2);
 assert.equal((await guard.protect(live)).mode,'shared');
 assert.equal(page.version.number,2);
 await assert.rejects(guard.protect({...live,markerFor:()=> 'atgv-'+'b'.repeat(24)}),/reserved/);
 const root='BR-DRAFT-00000000-0000-4000-8000-000000000001/R-001';
 const next=ledger.allocate(ledger.decode(page,{projectScope,spaceId:'2',pageId:'1'}).state,{projectScope,roots:[root],actor:'b',verifiedFloor:20});
 assert.equal(next.assignments[0].brId,'BR-022');
 assert.throws(()=>ledger.claimLegacy(next.state,{projectScope,claims:[{root:'LEGACY-'+'c'.repeat(24),number:22}],actor:'c'}),/reserved/);
});
