'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),order=require('../src/jira-completion-order');
const mk=(key,type,label,statusCategory='new',parentKey='',created='2026-12-01T10:00:00Z',summary='')=>({key,type,labels:label?[label]:[],statusCategory,parentKey,created,summary});
function fixture(){
 return [
  mk('APP-10','Epic','BR-001-C1','new','','2026-12-01T10:00:00Z','BR-001: Login'),
  mk('APP-11','Task','BR-001-A1','done','APP-10'),
  mk('APP-12','Task','BR-001-A2','new','APP-10'),
  mk('APP-13','Task','BR-001-B1','new','APP-10'),
  mk('APP-14','Task','BR-001-B2','new','APP-10'),
  mk('APP-20','Epic','BR-002-B1','new','','2026-12-01T11:00:00Z','BR-001: Dashboard (another source document)'),
  mk('APP-21','Task','BR-002-A1','new','APP-20')
 ];
}
const get=(rows,key)=>order.project(rows).find(r=>r.key===key);
test('first BR must fully complete before second BR, including root and reopened children',()=>{
 const r=fixture();assert.equal(get(r,'APP-11').completionBlocked,false);assert.equal(get(r,'APP-13').completionBlocked,true);assert.equal(get(r,'APP-21').completionBlocked,true);
 for(const item of r.slice(1,5))item.statusCategory='done';
 assert.equal(get(r,'APP-21').completionBlocked,true);
 r[0].statusCategory='done';assert.equal(get(r,'APP-21').completionBlocked,false);
 r[3].statusCategory='new';assert.equal(get(r,'APP-21').completionBlocked,true);
});
test('BR phase ordering and parent closure require all preceding work',()=>{
 const r=fixture();assert.equal(get(r,'APP-14').completionBlocked,true);r[2].statusCategory='done';assert.equal(get(r,'APP-13').completionBlocked,false);r[3].statusCategory='done';assert.equal(get(r,'APP-14').completionBlocked,false);assert.equal(get(r,'APP-10').completionBlocked,true);r[4].statusCategory='done';assert.equal(get(r,'APP-10').completionBlocked,false);
});
test('BR numbering uses chronological root identity not duplicate document BR ids or list order',()=>{
 const r=fixture().map(x=>({...x,labels:[]})).reverse(),c=order.planContext(r);assert.equal(c.find(x=>x.key==='APP-11').brPrefix,'BR-001');assert.equal(c.find(x=>x.key==='APP-21').brPrefix,'BR-002');
 const after=fixture().filter(x=>x.key==='APP-20'||x.key==='APP-21');assert.equal(order.planContext(after)[0].brPrefix,'BR-002');
});
test('legacy labels migrate only through a complete scoped plan; preserve unrelated labels',()=>{
 const r=fixture();const originals=r.map(x=>({key:x.key,label:x.labels[0]}));for(const x of r)x.labels=[x.labels[0].split('-').pop(),'atgv-role-software-developer'];assert.equal(get(r,'APP-11').completionBlocked,true);assert.equal(order.validatePlan(r,originals).length,r.length);assert.throws(()=>order.validatePlan(r,originals.map(x=>x.key==='APP-21'?{...x,label:'BR-001-A3'}:x)),/wrong-BR/);
});
test('aggregate parents must follow children, and cross-BR dependencies cannot reverse chronological order',()=>{
 const r=fixture();assert.deepEqual(order.validatePlan(r,[]),[]);
 r[0].labels=['BR-001-A1'];r[1].labels=['BR-001-C1'];assert.throws(()=>order.validatePlan(r,[]),/Aggregate parent/);
 const q=fixture();q[1].dependsOn=['APP-21'];assert.throws(()=>order.validatePlan(q,[]),/dependency/);
});
test('duplicate order, unlinked issue and truncated inventory fail closed',()=>{
 const r=fixture();r[2].labels=['BR-001-A1'];assert.equal(get(r,'APP-11').completionBlocked,true);assert.throws(()=>order.validatePlan(r,[]));
 const q=fixture();q.push(mk('APP-50','Task',''));assert.throws(()=>order.planContext(q),/unambiguous/);assert.equal(get(q,'APP-50').completionBlocked,true);assert.equal(order.project(fixture(),{complete:false})[1].completionBlocked,true);
});
test('late testing and deployment apply independently within each BR',()=>{
 const r=[mk('APP-1','Epic','BR-001-D1','new','','2026-12-01T10:00:00Z','BR-001: login'),mk('APP-2','Task','BR-001-A1','new','APP-1','2026-12-01T10:00:00Z','Implement login API'),mk('APP-3','Task','BR-001-B1','new','APP-1','2026-12-01T10:00:00Z','Regression testing'),mk('APP-4','Task','BR-001-C1','new','APP-1','2026-12-01T10:00:00Z','Deploy production release')];assert.deepEqual(order.validatePlan(r,[]),[]);r[1].labels=['BR-001-B1'];r[2].labels=['BR-001-A1'];assert.throws(()=>order.validatePlan(r,[]),/phase order/);
});
