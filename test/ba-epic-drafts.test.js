'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {store,run}=require('../src/ba-epic-drafts');
test('Epic checkpoints persist before import and resume partial Grill answers without repeating previous stages',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-epic-'));
 try{
  const args={root,projectId:'demo',site:'https://example.atlassian.net',projectKey:'TC',actor:'ba'};
  let service=store(args),record=await service.create('https://example.atlassian.net/browse/TC-1');
  assert.equal((await service.list())[0].status,'Not completed · Import Jira Epic');
  assert.deepEqual(await store({...args,actor:'other'}).list(),[]);
  const item={id:'TC-1',reference:'TC-1',sourceType:'jira',status:'ready',summary:'Approval',text:'Approval is required.',type:'Epic',parent:null};
  let imports=0,models=0;
  const jira={importEpic:async()=>{imports++;return {items:[item],incomplete:false};}};
  const ai=async()=>{models++;return models===1?JSON.stringify({questions:[{sourceId:'TC-1',question:'Who approves?'},{sourceId:'TC-1',question:'When?'}]}):'## Requirements\nApproval workflow';};
  const progress=async(_title,_section,fn)=>fn({signal:new AbortController().signal,progress:{report(){}}});
  let ui={runProgress:progress,guided:async s=>s.kind==='sources'?{action:'start',selectedIds:['TC-1']}:{action:'pause',answers:['Manager','']}};
  await run({record,store:service,ui,jira,ai});service=store(args);record=await service.read(record.id);
  assert.equal(record.stage,'answers');assert.deepEqual(record.answers,['Manager','']);assert.equal((await service.list())[0].canResume,true);
  ui={runProgress:progress,guided:async s=>{if(s.kind==='questions'){assert.deepEqual(s.answers,['Manager','']);return ['Manager','Within one day'];}if(s.kind==='draft')return {action:'save',draft:s.draft};return 'Done';}};
  await run({record,store:service,ui,jira,ai});record=await service.read(record.id);
  assert.equal(record.stage,'complete');assert.equal(imports,1);assert.equal(models,2);assert.equal((await service.list())[0].publicationComplete,false);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('failed import retains a resumable record and never creates Jira issues',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-epic-'));
 try{
  const service=store({root,projectId:'demo',site:'https://example.atlassian.net',projectKey:'TC',actor:'ba'});
  const record=await service.create('https://example.atlassian.net/browse/TC-1');
  await assert.rejects(run({record,store:service,ui:{runProgress:async(_t,_s,fn)=>fn({signal:new AbortController().signal,progress:{report(){}}})},jira:{importEpic:async()=>({incomplete:true,error:'HTTP 503'})}}),/Resume this saved draft/);
  assert.equal((await service.read(record.id)).stage,'import');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
