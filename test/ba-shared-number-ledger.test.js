'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const ledger=require('../src/ba-shared-number-ledger');
const projectScope=ledger.scope('https://demo.atlassian.net','101');
const root=n=>'BR-DRAFT-00000000-0000-4000-8000-'+String(n).padStart(12,'0')+'/R-001';
const req=(roots,actor='a',verifiedFloor=20)=>({projectScope,roots,actor,verifiedFloor});
test('shared numeric allocations are monotonic, stable across owner changes and never reused',()=>{
 const a=ledger.allocate(ledger.blank(projectScope,10),req([root(1),root(2)]));
 assert.deepEqual(a.assignments.map(x=>x.brId),['BR-021','BR-022']);
 const b=ledger.allocate(a.state,req([root(1),root(3)],'b',30));
 assert.deepEqual(b.assignments.map(x=>x.brId),['BR-021','BR-031']);
 assert.equal(b.state.reservations[0].actor,'a');
 assert.throws(()=>ledger.allocate(b.state,req([root(1),root(1)])),/Invalid/);
 assert.throws(()=>ledger.validate({...b.state,reservations:[b.state.reservations[0],b.state.reservations[0]]},projectScope),/duplicate/);
});
test('canonical Confluence page CAS rejects concurrent reservation rather than overwriting',async()=>{
 let page={id:'1',spaceId:'2',status:'current',title:ledger.titleFor(projectScope),version:{number:1},body:{storage:{value:ledger.encode(ledger.blank(projectScope,20))}}};
 const args=actor=>({projectScope,spaceId:'2',pageId:'1',actor,identity:async()=>({me:actor,scope:'jira-confluence'}),
  readPage:async()=>structuredClone(page),updatePage:async({version,bodyHtml})=>{
   if(version!==page.version.number)throw Error('version conflict');
   page.version.number++;page.body.storage.value=bodyHtml;
  },roots:[root(actor==='a'?1:2)],verifiedFloor:20});
 const results=await Promise.allSettled([ledger.reserve(args('a')),ledger.reserve(args('b'))]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.filter(r=>r.status==='rejected').length,1);
 const a=await ledger.reserve(args('a')),b=await ledger.reserve(args('b'));
 assert.notEqual(a[0].brId,b[0].brId);
 assert.deepEqual(await ledger.reserve(args('a')),a);
 await assert.rejects(ledger.reserve({...args('a'),pageId:'999'}),/canonical/);
 await assert.rejects(ledger.reserve({...args('a'),identity:async()=>({me:'b',scope:'jira-confluence'})}),/account/);
});

test('canonical registry discovery is read-only and fails on missing or duplicate pages',async()=>{
 const state=ledger.allocate(ledger.blank(projectScope,20),req([root(1)])).state;
 const page={id:'1',spaceId:'2',status:'current',title:ledger.titleFor(projectScope),version:{number:2},body:{storage:{value:ledger.encode(state)}}};
 const args={projectScope,spaceId:'2',listPages:async()=>[page],readPage:async()=>page};
 const result=await ledger.inspect(args);
 assert.deepEqual(ledger.assignmentsFor(result.state,[root(1)]),[{root:root(1),brId:'BR-021'}]);
 assert.throws(()=>ledger.assignmentsFor(result.state,[root(2)]),/No verified/);
 await assert.rejects(ledger.inspect({...args,listPages:async()=>[]}),/not provisioned/);
 await assert.rejects(ledger.inspect({...args,listPages:async()=>[page,page]}),/Multiple/);
});
