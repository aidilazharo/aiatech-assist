'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const impact=require('../src/ba-grill-impact');
const question={id:'menu',question:'Which menu items are hidden, disabled or functional in MVP1a?',sourceIds:['BR-1'],roleId:'product-owner'};
const detail={id:'menu',scope:'The MVP1a navigation inventory cannot distinguish later lifecycle functionality from in-scope routes.',delivery:'The product owner cannot approve the MVP1a navigation scope before the UI and release work is sequenced.',implementation:'Frontend route registration, visibility checks and disabled-control behaviour depend on the approved inventory.',validation:'QA cannot define menu visibility assertions or verify that disabled navigation does not open later functionality.'};
test('specific impacts retain question identity and four distinct decision consequences',()=>{
 const result=impact.parse({impacts:[detail]},[question])[0];
 assert.equal(result.id,'menu');assert.equal(result.question,question.question);assert.equal(result.roleId,'product-owner');
 assert.match(result.projectImpact,/MVP1a navigation inventory/);assert.match(result.developmentImpact,/Frontend route registration/);
 assert.throws(()=>impact.parse({impacts:[]},[question]),/Each unresolved question/);
 assert.throws(()=>impact.parse({impacts:[{...detail,id:'other'}]},[question]),/unknown question identity/);
 assert.throws(()=>impact.parse({impacts:[{...detail,scope:'Scope may change'}]},[question]),/detailed scope impact/);
 assert.throws(()=>impact.parse({impacts:[{...detail,delivery:detail.scope}]},[question]),/distinct consequences/);
});
test('assessment uses only relevant selected sources, processes five per call and retries invalid responses',async()=>{
 const questions=Array.from({length:6},(_,i)=>({...question,id:'menu-'+i,question:question.question+' '+i}));
 let calls=0;
 const result=await impact.assess({questions,sources:[{id:'BR-1',text:'MVP1a navigation source'},{id:'BR-2',text:'PRIVATE_UNRELATED_SOURCE'}],answers:[],ai:async prompt=>{
  calls++;assert.match(prompt,/MVP1a navigation source/);assert.doesNotMatch(prompt,/PRIVATE_UNRELATED_SOURCE/);
  if(calls===1)return {impacts:[]};
  const batch=JSON.parse(prompt.split('\nQuestions: ')[1].split('\nRelevant existing answers')[0]);
  assert.ok(batch.length<=5);return {impacts:batch.map(q=>({...detail,id:q.id,scope:detail.scope+' Clarify '+q.question}))};
 }});
 assert.equal(result.length,6);assert.equal(calls,3);
 assert.deepEqual(await impact.assess({questions:[],sources:[],ai:async()=>{throw Error('No AI call expected');}}),[]);
});

test('long source context includes the material middle excerpt rather than only the document ends',()=>{
 const text='General boilerplate. '.repeat(4000)+' Unique MVP1a hidden disabled functional menu navigation inventory. '+' General boilerplate. '.repeat(4000);
 const prompt=impact.prompt([question],[{id:'BR-1',text}],{});
 assert.match(prompt,/Unique MVP1a hidden disabled functional menu navigation inventory/);
 assert.match(prompt,/Selected relevant source excerpts/);
});
test('webview host refuses direct or stale Grill confirmation for both workflows',async()=>{
 const {createBRWebview}=require('../src/ba-independent-cycle-workspace');
 let incoming,last;
 const panel={onDidDispose:()=>({dispose(){}}),webview:{onDidReceiveMessage:f=>{incoming=f;return {dispose(){}};},postMessage:message=>{last=message;return true;}}};
 const ui=createBRWebview(panel,'project',()=> 'session');
 const send=value=>incoming({type:'atgvIndependentBRAnswer',session:last.session,projectId:'project',id:last.id,value});
 try{
  const step={kind:'governed-questions',questions:[question],answers:['']};
  let pending=ui.guided(step);
  send({action:'finish',answers:[''],acknowledged:true});
  send({action:'finish-preview',answers:['']});
  assert.equal((await pending).action,'finish-preview');
  pending=ui.guided({...step,finishPreview:{answers:[''],impacts:[detail]}});
  send({action:'finish',answers:['Edited'],acknowledged:true});
  send({action:'finish',answers:[''],acknowledged:true});
  assert.deepEqual((await pending).answers,['']);
  const items=[{label:'Finish Grilling',action:'grill-impact'},{label:'Confirm Grilling',action:'grill-done'}];
  const workflow={writable:true,grillPending:true,grill:{questions:[{key:'scope',question:question.question}]}};
  pending=ui.pick(items,'Grill',{workflow});
  send({index:1,answers:[''],acknowledged:true});send({index:0,answers:['']});
  assert.equal((await pending).action,'grill-impact');
  pending=ui.pick(items,'Grill',{workflow:{...workflow,grillFinishPreview:{answers:[''],impacts:[detail]}}});
  send({index:1,answers:['Changed'],acknowledged:true});
  send({index:1,answers:[''],acknowledged:true});
  assert.equal((await pending).action,'grill-done');
 }finally{ui.dispose();}
});
