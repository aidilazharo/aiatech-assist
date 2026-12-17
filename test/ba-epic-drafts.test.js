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
  const governed=require('../src/ba-grilling-decisions');
  const question=(decisionKey,question)=>({decisionKey,question,sourceIds:['TC-1'],severity:'Critical',checks:['actorsAndRules'],why:'Missing rule',impact:'QA cannot verify',recommendation:'Confirm the rule',tradeoff:'Clarification takes time'});
  const raw={questions:[question('approver','Who approves?'),question('timing','When?')]};
  const qs=governed.questions(raw,[{id:'TC-1'}]);
  const ai=async()=>{models++;return models===1?JSON.stringify(raw):models===2?JSON.stringify({decisions:qs.map(q=>({id:q.id,status:'clear'}))}):'## Requirements\nApproval workflow';};
  const progress=async(_title,_section,fn)=>fn({signal:new AbortController().signal,progress:{report(){}}});
  let ui={runProgress:progress,guided:async s=>s.kind==='sources'?{action:'start',selectedIds:['TC-1']}:{action:'pause',answers:['Manager','']}};
  await run({record,store:service,ui,jira,ai});service=store(args);record=await service.read(record.id);
  assert.equal(record.stage,'answers');assert.deepEqual(record.answers,['Manager','']);assert.equal((await service.list())[0].canResume,true);
  ui={runProgress:progress,guided:async s=>{if(s.kind==='governed-questions'){if(!s.finishPreview){assert.deepEqual(s.answers,['Manager','']);return {action:'finish-preview',answers:['Manager','Within one day']};}assert.deepEqual(s.finishPreview.impacts,[]);return {action:'finish',acknowledged:true,answers:s.answers};}if(s.kind==='governed-readiness')return {action:'finish',confirmed:qs.map(q=>q.id),checks:governed.emptyChecks()};if(s.kind==='draft')return {action:'save',draft:s.draft};if(s.kind==='epic-destination')return undefined;return 'Done';}};
  await run({record,store:service,ui,jira,ai});record=await service.read(record.id);
  assert.equal(record.stage,'complete');assert.equal(imports,1);assert.equal(models,3);assert.equal((await service.list())[0].publicationComplete,false);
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

test('Continue Grilling advances five-question checkpoints; confirmed finish preserves unresolved role questions for Jira',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-epic-batch-'));
 try{
  const service=store({root,projectId:'demo',site:'https://example.atlassian.net',projectKey:'TC',actor:'ba'});
  let record=await service.create('https://example.atlassian.net/browse/TC-1');
  const item={id:'TC-1',reference:'TC-1',sourceType:'jira',status:'ready',summary:'Approval',text:'Approval is required.',type:'Epic'};
  const governed=require('../src/ba-grilling-decisions');
  const raw={questions:Array.from({length:6},(_,i)=>({decisionKey:'q'+i,question:i===5?'What API endpoint is required?':'Business question '+i+'?',sourceIds:['TC-1'],severity:'Important',checks:['scope'],why:'Missing evidence',impact:'Readiness at risk',projectImpact:'Schedule may change',developmentImpact:'Implementation needs clarification',recommendation:'Confirm the decision',tradeoff:'Clarify first',roleId:i===5?'software-developer':'business-analyst'}))};
  const qs=governed.questions(raw,[item]);
  record=await service.save(record,{stage:'answers',items:[item],selectedIds:['TC-1'],questions:qs,answers:qs.map(()=> '')});
  const progress=async(_t,_s,fn)=>fn({signal:new AbortController().signal,progress:{report(){}}});
  const ai=async prompt=>{
   if(prompt.startsWith('Verify user answers'))return {decisions:qs.map((q,i)=>({id:q.id,status:i===0?'clear':'pending',followUp:i===0?'':'Clarify with owner'}))};
   if(prompt.startsWith('Assess the consequences'))return {impacts:qs.slice(1).map(q=>({id:q.id,scope:'The outstanding '+q.question+' prevents defining the approval workflow scope.',delivery:'The workflow owner must clarify '+q.question+' before approval milestone sign-off.',implementation:'The approval workflow design depends on the decision represented by '+q.question,validation:'Approval workflow acceptance tests cannot assert the expected result of '+q.question}))};
   return '## Draft';
  };
  let calls=0;
  record=await run({record,store:service,ai,ui:{runProgress:progress,guided:async s=>{
   assert.equal(s.kind,'governed-questions');
   if(calls++===0){assert.equal(s.batchStart,0);return {action:'continue',answers:['Manager','','','','','']};}
   assert.equal(s.batchStart,5);assert.equal(s.answers[0],'Manager');return {action:'pause',answers:s.answers};
  }}});
  record=await service.read(record.id);assert.equal(record.grillCursor,5);
  await assert.rejects(run({record,store:service,ai,ui:{runProgress:progress,guided:async s=>({action:'finish',answers:s.answers})}}),/Confirm the Grill completion impact/);
  record=await service.read(record.id);
  record=await run({record,store:service,ai,ui:{runProgress:progress,guided:async s=>{
   if(s.kind==='governed-questions'){
    if(!s.finishPreview)return {action:'finish-preview',answers:s.answers};
    assert.equal(s.finishPreview.impacts.length,5);
    const impact=s.finishPreview.impacts.find(i=>i.question.includes('API endpoint'));assert.match(impact.implementation,/API endpoint/);
    assert.match(impact.validation,/acceptance tests/);
    return {action:'finish',answers:s.answers,acknowledged:true};
   }
   if(s.kind==='governed-readiness')return {action:'finish',confirmed:[qs[0].id],checks:governed.emptyChecks()};
   if(s.kind==='draft')return {action:'save',draft:s.draft};
   return undefined;
  }}});
  assert.equal(record.stage,'complete');const handoff=governed.handoff(record.reviewEvidence.decisions);
  assert.equal(handoff.length,5);assert.equal(handoff.find(q=>q.question.includes('API endpoint')).roleId,'software-developer');
  const snapshot=governed.snapshot({draft:record.draft,assessments:[],review:record.reviewEvidence,sourceIds:['TC-1']});
  assert.match(snapshot,/\[software-developer\] What API endpoint is required/);assert.match(snapshot,/Project impact: Scope and dependencies:/);assert.match(snapshot,/Development impact: Implementation and design:/);assert.match(snapshot,/Testing and acceptance:/);assert.doesNotMatch(snapshot,/Project impact: Schedule may change/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
