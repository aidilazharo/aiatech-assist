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
  const mixed={questions:[...raw.questions,question('endpoint','Which API endpoint should we use?'),{...question('ops','Who reviews the release checklist?'),roleId:'operations-support'}]};
  const qs=governed.questions(raw,[{id:'TC-1'}]);
  const ai=async()=>{models++;return models===1?JSON.stringify(mixed):models===2?JSON.stringify({decisions:qs.map(q=>({id:q.id,status:'clear'}))}):'## Requirements\nApproval workflow';};
  const progress=async(_title,_section,fn)=>fn({signal:new AbortController().signal,progress:{report(){}}});
  let ui={runProgress:progress,guided:async s=>s.kind==='sources'?{action:'start',selectedIds:['TC-1']}:{action:'pause',answers:['Manager','']}};
  await run({record,store:service,ui,jira,ai});service=store(args);record=await service.read(record.id);
  assert.equal(record.stage,'answers');assert.deepEqual(record.questions.map(q=>q.question),['Who approves?','When?']);assert.deepEqual(record.answers,['Manager','']);assert.equal((await service.list())[0].canResume,true);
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

test('BA-only batches require all five answers; finish assesses only unanswered current BA questions',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-epic-batch-'));
 try{
  const service=store({root,projectId:'demo',site:'https://example.atlassian.net',projectKey:'TC',actor:'ba'});
  let record=await service.create('https://example.atlassian.net/browse/TC-1');
  const item={id:'TC-1',reference:'TC-1',sourceType:'jira',status:'ready',summary:'Approval',text:'Approval is required.',type:'Epic'};
  const governed=require('../src/ba-grilling-decisions');
  const raw={questions:Array.from({length:7},(_,i)=>({decisionKey:'q'+i,question:i===2?'What API endpoint is required?':'Business question '+i+'?',sourceIds:['TC-1'],severity:'Important',checks:['scope'],why:'Missing evidence',impact:'Readiness at risk',recommendation:'Confirm the decision',tradeoff:'Clarify first',roleId:'business-analyst'}))};
  const qs=governed.questions(raw,[item]);
  record=await service.save(record,{stage:'answers',items:[item],selectedIds:['TC-1'],questions:qs,answers:qs.map(()=> '')});
  const progress=async(_t,_s,fn)=>fn({signal:new AbortController().signal,progress:{report(){}}});
  const ai=async prompt=>{
   if(prompt.startsWith('Verify user answers'))return {decisions:qs.flatMap((q,i)=>i===2?[]:[{id:q.id,status:i>=1&&i<=5?'clear':'pending',followUp:'Clarify with owner'}])};
   if(prompt.startsWith('Assess the consequences')){
    const questions=JSON.parse(prompt.split('\nQuestions: ')[1].split('\nRelevant existing answers')[0]);
    assert.deepEqual(questions.map(q=>q.id),[qs[6].id]);
    return {impacts:questions.map(q=>({id:q.id,scope:'The outstanding '+q.question+' prevents defining the approval workflow scope.',delivery:'The workflow owner must clarify the business decision before approval milestone sign-off.',implementation:'The approval workflow design depends on the particular pending business decision.',validation:'Approval workflow acceptance tests cannot assert the expected result of the decision.'}))};
   }
   return '## Draft';
  };
  await assert.rejects(run({record,store:service,ai,ui:{runProgress:progress,guided:async s=>{
   assert.deepEqual(s.batchIndices,[0,1,3,4,5]);
   return {action:'continue',answers:['Manager','TBD','', 'Staff','Payroll','Within a day','']};
  }}}),/Answer all questions in this batch/);
  record=await service.read(record.id);let calls=0;
  await run({record,store:service,ai,ui:{runProgress:progress,guided:async s=>{
   if(calls++===0)return {action:'continue',answers:['Manager','Owners','Unwanted technical answer','Staff','Payroll','Within a day','']};
   assert.deepEqual(s.batchIndices,[6]);assert.equal(s.answers[0],'Manager');assert.equal(s.answers[2],'');return {action:'pause',answers:s.answers};
  }}});
  record=await service.read(record.id);assert.equal(record.grillCursor,6);
  await assert.rejects(run({record,store:service,ai,ui:{runProgress:progress,guided:async s=>({action:'finish',answers:s.answers})}}),/Confirm the Grill completion impact/);
  record=await service.read(record.id);
  record=await run({record,store:service,ai,ui:{runProgress:progress,guided:async s=>{
   if(s.kind==='governed-questions'){
    if(!s.finishPreview)return {action:'finish-preview',answers:s.answers};
    assert.deepEqual(s.finishPreview.impacts.map(i=>i.id),[qs[6].id]);
    return {action:'finish',answers:s.answers,acknowledged:true};
   }
   if(s.kind==='governed-readiness'){assert.equal(s.questions.some(q=>q.id===qs[2].id),false);return {action:'finish',confirmed:[],checks:governed.emptyChecks()};}
   if(s.kind==='draft')return {action:'save',draft:s.draft};
   return undefined;
  }}});
  assert.equal(record.stage,'complete');const handoff=governed.handoff(record.reviewEvidence.decisions);
  assert.equal(handoff.some(q=>q.question.includes('API endpoint')),false);
  assert.doesNotMatch(governed.snapshot({draft:record.draft,review:record.reviewEvidence}),/API endpoint/);
  assert.match(handoff.find(q=>q.question===qs[6].question).projectImpact,/approval workflow scope/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('legacy saved Grill uses at most five questions and resumes within its current batch',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-epic-legacy-batches-'));
 try{
  const service=store({root,projectId:'demo',site:'https://example.atlassian.net',projectKey:'TC',actor:'ba'});
  let record=await service.create('https://example.atlassian.net/browse/TC-1');
  const questions=Array.from({length:12},(_,i)=>({question:'Business question '+(i+1)+'?',reference:'TC-1'}));
  record=await service.save(record,{stage:'answers',reviewVersion:0,questions,answers:questions.map(()=> '')});
  const sizes=[];
  const invoke=guided=>run({record,store:service,ui:{guided},ai:async()=>{throw Error('Unexpected generation');}});
  await invoke(async s=>{
   sizes.push(s.questions.length);
   assert.equal(s.confirm,'Continue Grilling');
   if(sizes.length===2)return {action:'pause',answers:['Saved second round','','','','']};
   return ['One','Two','Three','Four','Five'];
  });
  record=await service.read(record.id);assert.equal(record.grillCursor,5);
  assert.equal(record.answers[0],'One');assert.equal(record.answers[5],'Saved second round');
  await assert.rejects(invoke(async()=>['Saved second round','Two','TBD','Four','Five']),/Answer all questions in this batch/);
  record=await service.read(record.id);
  await invoke(async s=>{
   sizes.push(s.questions.length);
   if(s.questions.length===5){assert.equal(s.answers[0],'Saved second round');return ['Six','Seven','Eight','Nine','Ten'];}
   assert.equal(s.confirm,'Complete Grill & Continue');
   assert.deepEqual(s.questions,questions.slice(10));
   return undefined;
  });
  record=await service.read(record.id);assert.equal(record.grillCursor,10);
  assert.deepEqual(sizes,[5,5,5,2]);assert.equal(record.answers[9],'Ten');
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('guided Grill summary shows no more than five answered BA decisions without removing evidence',()=>{
 const {workspaceEvidence}=require('../src/ba-epic-drafts');
 const technical={question:'What is the deployment schedule?',severity:'Critical',answer:'Weekly'};
 const answered=Array.from({length:7},(_,i)=>({question:'Which business rule '+i+' applies?',severity:i<2?'Important':'Critical',answer:'Approved rule '+i}));
 const unanswered={question:'Who owns the exception?',severity:'Critical',answer:'TBD',status:'Pending'};
 const decisions=[technical,...answered,unanswered];
 const evidence=workspaceEvidence({stage:'draft',reviewEvidence:{decisions}});
 assert.equal(evidence.answeredDecisionCount,7);
 assert.deepEqual(evidence.decisions.map(q=>q.question),answered.slice(2).map(q=>q.question));
 assert.deepEqual(evidence.jiraBAQuestions.map(q=>q.question),[unanswered.question]);
 assert.equal(decisions.length,9);
});

test('guided saved BR advances directly to readiness when AI finds no further BA questions',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-epic-auto-grill-finish-'));
 try{
  const service=store({root,projectId:'demo',site:'https://example.atlassian.net',projectKey:'TC',actor:'ba'});
  let record=await service.create('https://example.atlassian.net/browse/TC-1');
  const item={id:'TC-1',reference:'TC-1',sourceType:'jira',status:'ready',summary:'Approval',text:'Approval is required.',type:'Epic'};
  const [q]=require('../src/ba-grilling-decisions').questions({questions:[{decisionKey:'owner',question:'Who approves?',sourceIds:[item.id],severity:'Critical',checks:['scope'],why:'Owner missing',impact:'Cannot approve requests',recommendation:'Confirm owner',tradeoff:'Clarify owner'}]},[item]);
  record=await service.save(record,{stage:'answers',items:[item],selectedIds:[item.id],questions:[q],answers:['']});
  const steps=[];
  const ai=async prompt=>{
   assert.match(prompt,/Finance supervisor/);
   return prompt.startsWith('Verify user answers')?{decisions:[{id:q.id,status:'clear'}]}:{questions:[]};
  };
  const ui={runProgress:async(_t,_s,fn)=>fn({signal:new AbortController().signal,progress:{report(){}}}),guided:async s=>{
   steps.push(s.kind);
   if(s.kind==='governed-questions')return {action:'continue',answers:['Finance supervisor']};
   assert.equal(s.kind,'governed-readiness');assert.equal(s.verification[0].status,'clear');
   return {action:'pause'};
  }};
  record=await run({record,store:service,ui,ai});
  assert.deepEqual(steps,['governed-questions','governed-readiness']);
  assert.equal(record.grillExhausted,true);
  steps.length=0;await run({record,store:service,ui,ai});assert.deepEqual(steps,['governed-readiness']);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
