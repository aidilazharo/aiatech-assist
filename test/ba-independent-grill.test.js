'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const g=require('../src/ba-independent-grill');
const {blank,change}=require('../src/ba-independent-cycle-store');
const checksum='a'.repeat(64),actor='owner';
test('Grill questions are bounded, source-bound and answers must be explicitly supplied',()=>{
 const questions=g.parse('{"questions":[{"key":"scope","question":"Which users are included?"}]}');
 assert.throws(()=>g.parse('{"questions":[{"key":"bad","question":"Test"}]}'),/Invalid Grill/);
 assert.throws(()=>g.answersFor(questions,[''],true),/Answer each/);
 assert.deepEqual(g.answersFor(questions,[''],false),['']);
 const record={sourceChecksum:checksum,questions,answers:['Staff only'],completed:true};
 assert.throws(()=>g.validate(record,'b'.repeat(64)),/source changed/);
 assert.match(g.merge({scope:'Original scope'},record).scope,/Original scope[\s\S]*Staff only/);
 assert.deepEqual(g.merge(g.merge({},record),record),g.merge({},record));
});
test('Grill state persists through draft saves and clears on source replacement',()=>{
 let s=blank('demo',actor);
 s=change(s,actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 assert.equal(g.pending(s),true);
 s=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions:[{key:'scope',question:'Which users?'}]});
 assert.throws(()=>change(s,'other','grill-save',{sourceChecksum:checksum,answers:['staff']}),/Read-only/);
 s=change(s,actor,'grill-save',{sourceChecksum:checksum,answers:['staff']});
 assert.equal(s.grill.completed,false);
 s=change(s,actor,'grill-complete',{sourceChecksum:checksum,answers:['staff']});
 assert.equal(g.pending(s),false);
 s=change(s,actor,'replace-source',{source:{checksum:'b'.repeat(64),name:'new.pdf',attachment:'source-'+'b'.repeat(64)+'.pdf'}});
 assert.equal(s.grill,undefined);assert.equal(g.pending(s),true);
});
test('empty question set needs explicit completion',()=>{
 const s=change(blank('demo',actor),actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 const q=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions:[]});
 assert.equal(g.pending(q),true);
 assert.equal(g.pending(change(q,actor,'grill-complete',{sourceChecksum:checksum,answers:[]})),false);
});

test('Saved incomplete Grill blocks discovery and decision generalization until completed',()=>{
 let s=change(blank('demo',actor),actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 s=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions:[{key:'scope',question:'Which users?'}]});
 assert.throws(()=>change(s,actor,'discovery',{answers:{}}),/Complete the Grill/);
 assert.throws(()=>change(s,actor,'generalize-decisions',{answers:{}}),/Complete the Grill/);
 s=change(s,actor,'grill-complete',{sourceChecksum:checksum,answers:['Staff only']});
 assert.doesNotThrow(()=>change(s,actor,'discovery',{answers:g.merge({},s.grill)}));
});

test('Model response normalization accepts exact discovery labels and common JSON shapes',()=>{
 assert.deepEqual(g.parse('{"questions":[{"category":"In scope and out of scope","text":"Who can approve?"},{"key":"SCOPE","question":"Who can approve?"}]}'),[{key:'scope',question:'Who can approve?',suggestions:[]}]);
 assert.deepEqual(g.parse([{discoveryKey:'business_rules',question:'Which rule applies?'}]),[{key:'businessRules',question:'Which rule applies?',suggestions:[]}]);
 assert.throws(()=>g.parse('{"questions":[{"key":"unknown","question":"Which rule?"}]}'),/unknown discovery key/);
 assert.throws(()=>g.parse('{"questions":[{"key":"scope","question":"Who?"},{"key":"data","question":"Who?"}]}'),/conflicting categories/);
 assert.throws(()=>g.parse('{"questions":null}'),/expected a questions array/);
 assert.throws(()=>g.normalizeQuestions([{key:'SCOPE',question:'Who?'}]),/Invalid Grill/);
});
test('Invalid AI JSON is repaired with bounded retry and model rotation',async()=>{
 const calls=[];
 const result=await g.generateQuestions({doc:'Example source',answers:{},ai:async(p,n,o)=>{calls.push({p,o});return calls.length===1?'{"questions":[{"key":"bad","question":"Who?"}]}':'{"questions":[{"key":"scope","question":"Who?"}]}';}});
 assert.deepEqual(result,[{key:'scope',question:'Who?',suggestions:[]}]);assert.equal(calls.length,2);
 assert.equal(calls[1].o.modelOffset,1);assert.match(calls[1].p,/Previous response failed validation/);
});
test('Repeated malformed Grill response never creates an empty successful review',async()=>{
 let calls=0;
 await assert.rejects(g.generateQuestions({doc:'Source',answers:{},ai:async()=>{calls++;return '{}';}}),/after 3 attempts/);
 assert.equal(calls,3);
});

test('Grill generates and hands off only material BA questions',async()=>{
 const questions=[...Array.from({length:7},(_,i)=>({key:'scope',question:'Which business user group '+i+'?',roleId:'business-analyst'})),{key:'constraints',question:'What are the response time, recovery point and recovery time targets?',roleId:'business-analyst'},{key:'constraints',question:'Which audit retention control is required?',roleId:'security-engineer'}];
 const result=await g.generateRound({doc:'Source',answers:{},ai:async prompt=>{assert.match(prompt,/Do not generate questions for any other role/);return {questions};}});
 assert.equal(result.questions.length,5);
 assert.equal(result.deferred.length,2);
 assert.ok(result.deferred.every(q=>q.roleId==='business-analyst'));
 const final=await g.generateRound({doc:'Source',answers:{},final:true,ai:async()=>({questions})});
 assert.equal(final.questions.length,0);assert.equal(final.deferred.length,7);
});
test('Done needs explicit impact confirmation and preserves unanswered questions without marking them answered',()=>{
 let s=change(blank('demo',actor),actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 const questions=[{key:'scope',question:'Which users?'},{key:'businessRules',question:'Who approves exceptions?'}];
 const deferred=[{key:'constraints',question:'What is the backup schedule?',roleId:'operations-support'}];
 s=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions,deferred});
 assert.throws(()=>change(s,actor,'grill-done',{sourceChecksum:checksum,answers:['Staff only','']}),/Confirm the impact/);
 s=change(s,actor,'grill-done',{sourceChecksum:checksum,answers:['Staff only',''],acknowledged:true,deferred:[]});
 assert.equal(g.pending(s),false);assert.equal(s.grill.stoppedEarly,true);assert.equal(s.grill.answers[1],'');
 const open=g.deferredFor(s.grill);assert.equal(open.length,1);assert.equal(open[0].roleId,'business-analyst');
 const merged=g.merge({},s.grill);assert.match(merged.scope,/Staff only/);assert.match(merged.questions,/not approved decisions/);assert.match(merged.questions,/Who approves exceptions/);assert.equal(merged.businessRules,undefined);
});

test('handoff impact reports BA gaps only, even when historical records include other roles',()=>{
 const record={questions:[{key:'scope',question:'Which users?'},{key:'businessRules',question:'Who approves?'}],history:[{question:{key:'scope',question:'Which country?'},answer:'Malaysia'}],deferred:[{key:'constraints',question:'What is the RTO?',roleId:'solution-architect'}]};
 const report=g.handoffImpact(record,['Staff',''],[{key:'constraints',question:'What is the RTO?',roleId:'solution-architect'},{key:'data',question:'Which encryption controls?',roleId:'security-engineer'},{key:'scope',question:'Who signs off the exception?'}]);
 assert.equal(report.answered,2);assert.equal(report.currentUnanswered,1);assert.equal(report.total,2);assert.equal(report.newlyIdentified,1);assert.equal(report.groups.length,1);assert.equal(report.groups[0].roleId,'business-analyst');assert.equal(report.assessmentFailed,false);
 assert.equal(g.handoffImpact(record,['Staff',''],[],true).assessmentFailed,true);
});
test('confirmed current detailed impact replaces the generic impact for the deferred Jira question',()=>{
 let s=change(blank('demo',actor),actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 const deferred={key:'businessRules',question:'Who approves policy exceptions?',roleId:'business-analyst',projectImpact:'Generic schedule risk',developmentImpact:'Generic rework risk'};
 s=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions:[],deferred:[deferred]});
 const detailed={...deferred,projectImpact:'Scope and dependencies: business owner approval prevents requirements sign-off.',developmentImpact:'Implementation and design: the approval workflow and its expected outcome depend on the authorized approver.'};
 s=change(s,actor,'grill-done',{sourceChecksum:checksum,answers:[],deferred:[detailed],acknowledged:true});
 assert.equal(g.deferredFor(s.grill)[0].projectImpact,detailed.projectImpact);
 assert.equal(g.deferredFor(s.grill)[0].developmentImpact,detailed.developmentImpact);
});

test('Continue validation rejects blank and placeholder answers without treating technical questions as BA questions',()=>{
 const grill=require('../src/ba-independent-grill');
 const qs=[{question:'Who approves the request?'},{question:'Which database schema applies?',roleId:'business-analyst'},{question:'Which people are eligible?'}];
 assert.deepEqual(grill.batchIndices(qs),[0,2]);
 assert.deepEqual(grill.unansweredBatch(qs,['Manager','','TBD.']),[qs[2]]);
 assert.throws(()=>grill.requireBatchAnswers(qs,['Manager','','Unknown']),/Answer all questions in this batch/);
 assert.doesNotThrow(()=>grill.requireBatchAnswers(qs,['Manager','','Employees only']));
});

test('initial workspace checkpoint keeps oversized input out of the active BA round',()=>{
 let s=change(blank('demo',actor),actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 const offered=Array.from({length:8},(_,i)=>({key:'scope',question:i===1?'Which API endpoint should be implemented?':'Business question '+i+'?'}));
 s=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions:offered});
 assert.deepEqual(s.grill.questions.map(q=>q.question),[0,2,3,4,5].map(i=>offered[i].question));
 assert.deepEqual(s.grill.deferred.map(q=>q.question),[6,7].map(i=>offered[i].question));
 assert.throws(()=>change(s,actor,'grill-next',{sourceChecksum:checksum,answers:['a','b','c','d','e'],questions:[offered[1]]}),/Invalid next Grill round/);
});

test('unanswered BA questions reach the related Jira Epic payload without duplicating an answered question',()=>{
 const current=[{key:'scope',question:'Who can submit a request?'},{key:'scope',question:'Which business priority should apply?'},{key:'scope',question:'Who approves the request?'}];
 const technical={key:'scope',question:'Which API endpoint is required?'};
 const base=change(blank('demo',actor),actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 const inProgress=change(base,actor,'grill-questions',{sourceChecksum:checksum,questions:current,deferred:[technical]});
 const preview=require('../src/ba-independent-jira-preview');
 assert.deepEqual(preview.grillHandoff(inProgress),[]);
 const s=change(inProgress,actor,'grill-done',{sourceChecksum:checksum,answers:['Staff','TBD',''],acknowledged:true,deferred:[{...current[0],question:'WHO CAN SUBMIT A REQUEST?'}]});
 const root={id:s.id+'/R-001',title:'Request approvals',objective:'Route requests',scope:'Submission and approval',acceptanceCriteria:'Approved requests appear in the queue',features:[]};
 const prepared={...s,review:{confirmed:true},requirements:[root]};
 const plan=preview.prepare(prepared),epic=plan.items.find(x=>x.kind==='Epic');
 const {publishDescription}=require('../src/jira-preview-details');
 const description=publishDescription(epic,epic.jiraDetails,new Set());
 assert.match(description,/\[business-analyst\] Which business priority should apply\?/);
 assert.match(description,/\[business-analyst\] Who approves the request\?/);
 assert.doesNotMatch(description,/Which API endpoint is required/);
 assert.ok(!plan.items.some(item=>item.path.endsWith('GRILL-SOFTWARE-DEVELOPER')));
 // A legacy prepared plan still rebuilds its exact saved payload; a newly
 // prepared plan must never include the historical technical question.
 const history={...prepared,grill:{...prepared.grill,deferred:[...prepared.grill.deferred,technical]}};
 assert.doesNotMatch(preview.prepare(history).items[0].description,/Which API endpoint/);
 assert.match(preview.prepare({...history,jiraPlan:{}},{preserveSaved:true}).items[0].description,/Which API endpoint/);
 assert.doesNotMatch(preview.prepare({...history,jiraPlan:{grillHandoffScope:'ba-only'}}).items[0].description,/Which API endpoint/);
 assert.doesNotMatch(description,/Who can submit a request/i);
 assert.deepEqual(s.grill.answers,['Staff','TBD','']); // preserve the original evidence
});

test('editing an Epic description preserves its mandatory unanswered BA register',()=>{
 const preview=require('../src/ba-independent-jira-preview');
 const id='BR-DRAFT-test',path=id+'/R-001';
 const requirements=[{id:path,title:'Requests',objective:'Handle requests',scope:'Incoming requests',acceptanceCriteria:'Requests are tracked',features:[]}];
 const state={projectId:'demo',id,ownerId:'owner',source:{checksum},answers:{},review:{confirmed:true},requirements,grill:{completed:true,stoppedEarly:true,questions:[{key:'scope',question:'Who can approve?' }],answers:['']}};
 const first=preview.prepare(state);
 assert.match(first.editorItems[0].locked,/Who can approve/);
 assert.doesNotMatch(first.editorItems[0].description,/Who can approve/);
 const plan=preview.prepare({...state,jiraPreviewEdits:[{path,summary:'Requests',description:'Reviewed description',acceptanceCriteria:'Requests are tracked',definitionOfDone:''}]});
 assert.match(plan.items[0].description,/^Reviewed description/);
 assert.match(plan.items[0].description,/\[business-analyst\] Who can approve/);
});

test('the current BA round picks the top five material questions even if AI returns them out of order',async()=>{
 const candidate=(question,severity,roleId='business-analyst')=>({key:'scope',question,severity,roleId});
 const minor=candidate('What wording is preferred?','Minor');
 const api=candidate('Which API endpoint should we use?','Critical');
 const important=[0,1,2,3].map(i=>candidate('Who handles business exception '+i+'?','Important'));
 const critical=['Who may authorize the request?','Which customer segment is included?','When is a request considered accepted?'].map(q=>candidate(q,'Critical'));
 const model=[minor,...important,api,...critical];
 const round=await g.generateRound({ai:async()=>({questions:model}),doc:'Request approval workflow',answers:{}});
 assert.deepEqual(round.questions.map(q=>q.question),[...critical,...important.slice(0,2)].map(q=>q.question));
 assert.deepEqual(round.deferred.map(q=>q.question),important.slice(2).map(q=>q.question));
 assert.ok(round.deferred.every(q=>q.roleId==='business-analyst'));
 let s=change(blank('demo',actor),actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 s=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions:model});
 assert.equal(s.grill.questions.length,5);
 assert.deepEqual(s.grill.questions.map(q=>q.severity),['Critical','Critical','Critical','Important','Important']);
 assert.deepEqual(g.batchIndices([minor,api,critical[0]]),[2]);
});

test('a complete round is studied, needed deferred BA decisions can return, and answered questions cannot repeat',async()=>{
 const question=(text,severity='Important')=>({key:'scope',question:text,severity});
 const first=Array.from({length:5},(_,i)=>question('Which staff category handles stage '+i+'?', 'Critical'));
 const reserved=question('Who can approve the exception?');
 const technical=question('Which API endpoint handles exceptions?','Critical');
 const answer=Array.from({length:5},(_,i)=>'Verified business answer '+i+' '+('a'.repeat(4700))+' END-ANSWER-'+i);
 let s=change(blank('demo',actor),actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 s=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions:[...first,reserved,technical],completeWhenEmpty:true});
 assert.equal(s.grill.questions.length,5);
 assert.throws(()=>g.requireBatchAnswers(s.grill.questions,[...answer.slice(0,4),'Not yet decided']),/Answer all/);
 const followup=question('Which exceptions require a second approver?');
 const next=await g.generateRound({doc:'Case approval workflow.',answers:g.roundEvidence(s.answers,s.grill,answer),ai:async prompt=>{
  for(let i=0;i<5;i++)assert.ok(prompt.includes('END-ANSWER-'+i));
  assert.match(prompt,/previously deferred material BA question/i);
  return {questions:[{...first[0],question:'  WHICH staff category handles stage 0? '},reserved,technical,followup]};
 }});
 assert.deepEqual(next.questions.map(q=>q.question),[reserved.question,followup.question]);
 s=change(s,actor,'grill-next',{sourceChecksum:checksum,answers:answer,...next});
 assert.equal(s.grill.history[4].answer,answer[4]);
 assert.equal(s.grill.deferred.some(q=>q.question===reserved.question),false);
 const finalAnswers=['Finance Manager','High value requests'];
 const last=await g.generateRound({doc:'Case approval workflow.',answers:g.roundEvidence(s.answers,s.grill,finalAnswers),ai:async()=>({questions:[first[3],reserved,technical]})});
 assert.deepEqual(last.questions,[]);
 s=change(s,actor,'grill-complete',{sourceChecksum:checksum,answers:finalAnswers,...last});
 assert.equal(g.pending(s),false);
 assert.deepEqual(g.deferredFor(s.grill),[]);
});

test('an initial assessment with no material BA questions goes straight to the next stage',()=>{
 let s=change(blank('demo',actor),actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 s=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions:[{key:'scope',question:'Which API endpoint is required?'}],completeWhenEmpty:true});
 assert.equal(s.grill.completed,true);
 assert.equal(g.pending(s),false);
 assert.equal(s.grill.questions.length,0);
 assert.deepEqual(g.deferredFor(s.grill),[]);
});

test('saved BA answers survive multiple rounds and early completion without showing skipped decisions',()=>{
 const question=i=>({key:'scope',question:'Which customer segment is in scope for service '+i+'?',roleId:'business-analyst'});
 let s=change(blank('demo',actor),actor,'upload',{source:{checksum,name:'sample.pdf',attachment:'source-'+checksum+'.pdf'}});
 const first=Array.from({length:5},(_,i)=>question(i+1)),second=[question(6),question(7)];
 const initial=first.map((_,i)=>'Customer segment '+(i+1));
 s=change(s,actor,'grill-questions',{sourceChecksum:checksum,questions:first});
 s=change(s,actor,'grill-next',{sourceChecksum:checksum,answers:initial,questions:second});
 assert.deepEqual(g.answeredQuestions(s.grill).map(x=>x.answer),initial);
 s=change(s,actor,'grill-done',{sourceChecksum:checksum,answers:['Customer segment 6','Not yet decided'],acknowledged:true});
 assert.deepEqual(g.answeredQuestions(s.grill).map(x=>x.answer),[...initial,'Customer segment 6']);
 assert.deepEqual(g.deferredFor(s.grill).map(q=>q.question),[question(7).question]);
 assert.deepEqual(g.answeredQuestions({...s.grill,answers:['','']}),g.answeredQuestions({...s.grill,completed:false}));
 assert.deepEqual(g.answeredQuestions(undefined),[]);
});
test('the answer history excludes non-BA, pending and duplicate entries',()=>{
 const a={key:'scope',question:'Which customers are in scope?'},b={key:'scope',question:'Which retailers are in scope?'};
 const input={completed:true,history:[{question:a,answer:'A'},{question:b,answer:'B'},{question:{...a,question:'Which database engine?'},answer:'Postgres'},{question:{...a,question:'Which channels?'},answer:'TBD'}],questions:[a,b],answers:['Updated A','']};
 assert.deepEqual(g.answeredQuestions(input),[{question:a.question,answer:'Updated A'},{question:b.question,answer:'B'}]);
});
