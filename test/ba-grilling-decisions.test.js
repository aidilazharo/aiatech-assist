'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const g=require('../src/ba-grilling-decisions');
const core=require('../src/ba-new-requirement');
const selected=[{id:'APP-11',text:'Send on submission'},{id:'APP-12',text:'Send only after approval'}];
const q={decisionKey:'finance-trigger',sourceIds:['APP-11','APP-12'],severity:'Critical',checks:['dependencies'],question:'Which trigger?',why:'Conflicting rules',impact:'QA cannot verify pending state',recommendation:'Wait until Approved',tradeoff:'Later finance update'};
test('selected-source shared decision, ambiguity, defer and explicit resolution',()=>{
 const qs=g.questions({questions:[q]},selected);
 assert.equal(qs.length,1);assert.deepEqual(qs[0].sourceIds,['APP-11','APP-12']);
 assert.throws(()=>g.questions({questions:[{...q,sourceIds:['APP-13']}]},selected),/Invalid decision source/);
 assert.throws(()=>g.questions({questions:[q,q]},selected),/Duplicate/);
 const v=g.verification({decisions:[{id:qs[0].id,status:'ambiguous',followUp:'Which role?'}]},qs);
 assert.equal(g.decisions(qs,['usual approver'],v,[qs[0].id])[0].status,'Open');
 const clear=[{id:qs[0].id,status:'clear'}];
 assert.equal(g.decisions(qs,['Not yet decided'],clear,[qs[0].id])[0].status,'Pending');
 assert.equal(g.decisions(qs,['Approved only'],clear,[])[0].status,'Open');
 assert.equal(g.decisions(qs,['Approved only'],clear,[qs[0].id])[0].status,'Resolved');
});
test('critical decisions cap readiness and remain in immutable snapshot',()=>{
 const qs=g.questions({questions:[q]},selected);
 const ds=g.decisions(qs,[''],[],[]);
 const checks=g.emptyChecks().map(c=>({...c,status:'Met',evidence:'User verified',confirmed:true}));
 const r=g.summary(ds,checks);
 assert.equal(r.readiness.displayed,69);assert.equal(r.readiness.recommendFinish,false);assert.equal(r.readiness.canFinish,true);
 const snapshot=g.snapshot({draft:'Reviewed draft',assessments:[],review:r,sourceIds:['APP-11','APP-12']});
 assert.match(snapshot,/QA cannot verify pending state/);assert.match(snapshot,/Low confidence: critical decision pending/);
});
test('reviewed snapshot plan attaches only exact snapshot after permission and confirmation',async()=>{
 const plan=core.createReviewSnapshotPlan({version:'v1',snapshot:{name:'review.md',bytes:Buffer.from('Review')},epic:{key:'EPIC-100',summary:'Destination'},canAttach:true});
 let writes=0;const upload=async()=>{writes++;return {id:'1'};};
 const opts={plan,validateDestination:async()=>({key:'EPIC-100',canAttach:true}),upload,persist:async()=>{}};
 await assert.rejects(core.publishEvidence({...opts,confirmedId:'wrong'}),/Explicit confirmation/);assert.equal(writes,0);
 assert.equal((await core.publishEvidence({...opts,confirmedId:plan.confirmationId})).complete,true);assert.equal(writes,1);
});

test('guided review moves only unanswered BA questions to its Jira Publication list and retains them in the attachment',()=>{
 const qs=g.questions({questions:[
  q,{...q,decisionKey:'ba-next',question:'Who approves a submission?'},{...q,decisionKey:'technical',question:'Which API endpoint is required?'}
 ]},selected);
 const decisions=g.decisions(qs,['TBD','Finance',''],[],[]);
 const reviewEvidence=g.summary(decisions,g.emptyChecks());
 const {workspaceEvidence}=require('../src/ba-epic-drafts');
 const base={reviewVersion:1,questions:qs,answers:['TBD','Finance',''],reviewEvidence};
 assert.deepEqual(workspaceEvidence({...base,stage:'answers'}).jiraBAQuestions,[]);
 const evidence=workspaceEvidence({...base,stage:'review'});
 assert.deepEqual(evidence.jiraBAQuestions.map(x=>x.question),['Which trigger?']);
 const snapshot=g.snapshot({draft:'Reviewed draft',assessments:[],review:reviewEvidence,sourceIds:['APP-11','APP-12']});
 assert.match(snapshot,/\[business-analyst\] Which trigger\?/);
 assert.match(snapshot,/\[software-developer\] Which API endpoint is required\?/);
});
