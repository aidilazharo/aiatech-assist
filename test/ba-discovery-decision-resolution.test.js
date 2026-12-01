'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {QUESTIONS,assess}=require('../src/ba-discovery');
const resolve=require('../src/ba-discovery-decision-resolution');
const answers=questions=>({...Object.fromEntries(QUESTIONS.map(([key])=>[key,'Source-defined workflow.'])),questions});
const reply=resolutions=>JSON.stringify({resolutions});
test('source-backed answers and explicit draft proposals preserve original decisions',()=>{
 const input=answers('Which queue receives the request?\nHow should draft reminders work?');
 const result=resolve.apply(reply([
  {index:0,basis:'source',answer:'Route to intake.',evidence:'Route all requests to the intake queue.',rationale:'Document specifies routing.'},
  {index:1,basis:'proposal',answer:'Use a configurable reminder interval.',evidence:'',rationale:'Reversible implementation default.'}
 ]),input,'Route all requests to the intake queue.');
 assert.equal(result.changed,true);assert.equal(assess(result.answers).canApprove,true);
 assert.match(result.answers.businessRules,/Original decision: Which queue/);
 assert.match(result.answers.businessRules,/not approved policy/);
 assert.equal(input.questions,'Which queue receives the request?\nHow should draft reminders work?');
});
test('unverified evidence and sensitive proposals remain open',()=>{
 const input=answers('Who has approval authority?\nWhich queue is used?');
 const result=resolve.apply(reply([
  {index:0,basis:'proposal',answer:'A manager.',rationale:'Guess.',evidence:''},
  {index:1,basis:'source',answer:'Queue A.',rationale:'Guess.',evidence:'Fabricated quotation from source.'}
 ]),input,'No matching evidence.');
 assert.equal(result.changed,true);assert.equal(result.feedback.length,2);assert.equal(assess(result.answers).needsDecision,true);
 assert.equal(resolve.canDraft({answers:result.answers,decisionDraft:result.decisionDraft}),true);
 assert.equal(resolve.canDraft({answers:result.answers}),false);
 assert.match(result.answers.businessRules,/hold the affected business execution/);
});
test('partial resolution preserves remaining decisions and rejects omitted entries',()=>{
 const input=answers('Which queue is used?\nWhat is the budget?');
 const rows=[
  {index:0,basis:'source',answer:'Intake.',evidence:'Use the intake queue for requests.',rationale:'Explicit source.'},
  {index:1,basis:'unresolved',answer:'Ask budget owner.',rationale:'No approved funding amount.',evidence:''}
 ];
 const result=resolve.apply(reply(rows),input,'Use the intake queue for requests.');
 assert.equal(result.answers.questions,'What is the budget?');
 assert.equal(assess(result.answers).needsDecision,true);
 assert.throws(()=>resolve.apply(reply(rows.slice(0,1)),input,''),/every outstanding decision/);
});

test('generalized draft binding cannot authorize changed decisions',()=>{
 const input=answers('Who has approval authority?');
 const result=resolve.apply(reply([{index:0,basis:'unresolved',answer:'Configure an approver matrix.',rationale:'Missing authorized policy.',evidence:''}]),input,'');
 assert.equal(resolve.canDraft({answers:result.answers,decisionDraft:result.decisionDraft}),true);
 assert.equal(assess(result.answers).canApprove,false);
 assert.equal(resolve.canDraft({answers:{...result.answers,questions:'Different decision'},decisionDraft:result.decisionDraft}),false);
});
