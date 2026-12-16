'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const r=require('../src/ba-grilling-rubric');
const example=[2,2,3,3,4,3,2,2,1,4,3,3,2];
const rows=scores=>r.DIMENSIONS.map(([name],i)=>({name,score:scores[i],rationale:'Fixture evidence for '+name}));
test('AC13a billing example and AC13b all boundaries',()=>{
 const x=r.score(rows(example));assert.equal(x.weightedTotal,67);assert.equal(x.index,42);assert.equal(x.band,'High');assert.deepEqual(x.redFlags,[]);
 for(const [index,band] of [[0,'Low'],[20,'Low'],[21,'Moderate'],[40,'Moderate'],[41,'High'],[60,'High'],[61,'Very high'],[80,'Very high'],[81,'Extreme'],[100,'Extreme']])assert.equal(r.band(index),band);
 assert.throws(()=>r.score(rows(example).slice(1)),/13/);
});
test('AC13d red flags alter band not index; extreme requires plan',()=>{
 for(const name of ['Clarity','Integrations','Novelty','Security','Deployment']){
  const s=rows(example);s.find(d=>d.name===name).score=5;
  const x=r.score(s),y=r.score(s,{mitigation:'plan',riskPlan:'Explicit risk mitigation'});
  assert.equal(x.index,y.index);assert.ok(x.redFlags.includes(name));assert.ok(y.requiresPlan);
 }
 assert.throws(()=>r.score(rows(Array(13).fill(5))),/evidence/);
 assert.equal(r.score(rows(Array(13).fill(5)),{riskPlan:'Mitigation'}).band,'Extreme');
 assert.equal(r.rollupGap(55,40),false);assert.equal(r.rollupGap(56,40),true);
});
test('AC15a readiness excludes only verified N/A; AC15b and AC16a cap',()=>{
 const checks=r.CHECKS.map(([key],i)=>({key,status:i===1?'Open':i===3?'Not Applicable':'Met',verified:i!==3}));
 assert.equal(r.readiness(checks).raw,65);checks[3].verified=true;assert.equal(r.readiness(checks).raw,76);
 const all=r.CHECKS.map(([key])=>({key,status:'Met',verified:true}));
 all[3].status='Open';assert.equal(r.readiness(all).raw,85);assert.equal(r.readiness(all).recommendFinish,true);
 assert.equal(r.readiness(all,true).displayed,69);assert.equal(r.readiness(all,true).recommendFinish,false);assert.equal(r.readiness(all,true).canFinish,true);
 all[0].contradiction=true;assert.equal(r.readiness(all).recommendFinish,false);
});
test('independent assessment is source-bound and validates saved math',()=>{
 const a=r.normalizeAssessment({dimensions:rows(example),confidence:'Medium',risks:[],assumptions:[],questions:['Confirm sandbox'],dependencies:[],nextStep:'Confirm sandbox'},{id:'APP-11',label:'Billing [APP-11]',type:'Story'});
 assert.equal(a.index,42);assert.equal(a.confidence,'Medium');assert.equal(r.validateAssessment(a),a);
 assert.throws(()=>r.validateAssessment({...a,index:99}),/mismatch/);
});
