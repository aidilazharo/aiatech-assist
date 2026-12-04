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
// A plan can have unresolved order or dependencies while role work remains available.
function orderBlocked(rows,key){
 const {index,states,graph,errors,unresolved,satisfied}=order.inspectOrder(rows);
 const root=index.membership.get(key);
 return Boolean(index.groups.get(root)?.error||states.get(root)?.issues.size||
  errors.has(key)||unresolved.has(key)||[...graph.get(key)].some(dep=>satisfied.get(dep)!==true));
}
test('the order plan keeps independent BRs parallel regardless of creation number',()=>{
 const r=fixture();assert.equal(orderBlocked(r,'APP-11'),false);assert.equal(orderBlocked(r,'APP-13'),true);assert.equal(orderBlocked(r,'APP-21'),false);
 r[6].statusCategory='done';assert.equal(orderBlocked(r,'APP-20'),false);
 r[2].statusCategory='new';assert.equal(orderBlocked(r,'APP-20'),false);
});
test('root-level dependencies block the entire dependent BR until prerequisite root and children are complete',()=>{
 const r=fixture();r[5].dependsOn=['APP-10'];assert.equal(orderBlocked(r,'APP-21'),true);
 for(const item of r.slice(1,5))item.statusCategory='done';
 assert.equal(orderBlocked(r,'APP-21'),true);
 r[0].statusCategory='done';assert.equal(orderBlocked(r,'APP-21'),false);
 r[3].statusCategory='new';assert.equal(orderBlocked(r,'APP-21'),true);
});
test('BR phase ordering and parent closure require all preceding work',()=>{
 const r=fixture();assert.equal(orderBlocked(r,'APP-14'),true);r[2].statusCategory='done';assert.equal(orderBlocked(r,'APP-13'),false);r[3].statusCategory='done';assert.equal(orderBlocked(r,'APP-14'),false);assert.equal(orderBlocked(r,'APP-10'),true);r[4].statusCategory='done';assert.equal(orderBlocked(r,'APP-10'),false);
});
test('BR numbering uses chronological root identity not duplicate document BR ids or list order',()=>{
 const r=fixture().map(x=>({...x,labels:[]})).reverse(),c=order.planContext(r);assert.equal(c.find(x=>x.key==='APP-11').brPrefix,'BR-001');assert.equal(c.find(x=>x.key==='APP-21').brPrefix,'BR-002');
 const after=fixture().filter(x=>x.key==='APP-20'||x.key==='APP-21');assert.equal(order.planContext(after)[0].brPrefix,'BR-002');
});
test('legacy labels migrate only through a complete scoped plan; preserve unrelated labels',()=>{
 const r=fixture();const originals=r.map(x=>({key:x.key,label:x.labels[0]}));for(const x of r)x.labels=[x.labels[0].split('-').pop(),'atgv-role-software-developer'];assert.equal(orderBlocked(r,'APP-11'),true);assert.equal(order.validatePlan(r,originals).length,r.length);assert.throws(()=>order.validatePlan(r,originals.map(x=>x.key==='APP-21'?{...x,label:'BR-001-A3'}:x)),/wrong-BR/);
});
test('aggregate parents must follow children, and explicit cross-BR dependencies may reverse creation order',()=>{
 const r=fixture();assert.deepEqual(order.validatePlan(r,[]),[]);
 r[0].labels=['BR-001-A1'];r[1].labels=['BR-001-C1'];assert.throws(()=>order.validatePlan(r,[]),/Aggregate parent/);
 const q=fixture();q[1].dependsOn=['APP-21'];assert.deepEqual(order.validatePlan(q,[]),[]);assert.equal(orderBlocked(q,'APP-11'),true);q[6].statusCategory='done';assert.equal(orderBlocked(q,'APP-11'),false);
});
test('duplicate order, unlinked issue and truncated inventory fail closed',()=>{
 const r=fixture();r[2].labels=['BR-001-A1'];assert.equal(orderBlocked(r,'APP-11'),true);assert.throws(()=>order.validatePlan(r,[]),/Duplicate/);
 const orphan=mk('APP-50','Task',''),q=[...fixture(),orphan];
 assert.deepEqual(order.planContext(q),order.planContext(fixture()));
 assert.throws(()=>order.planContext([orphan]),/No verified Jira BR scope available: APP-50/);
 const projection=order.project(q);
 const projected=projection.find(row=>row.key===orphan.key);
 assert.equal(projected.completionBlocked,true);
 assert.match(projected.completionBlockers.join(' '),/No unambiguous Jira BR root/);
 assert.equal(projection.find(row=>row.key==='APP-21').completionBlocked,false);
 assert.equal(orderBlocked(q,'APP-21'),false);
 q[1].labels=[];
 assert.throws(()=>order.validatePlan(q,[{key:orphan.key,label:'BR-001-A1'}]),/Invalid, duplicate or wrong-BR/);
 assert.deepEqual(order.validatePlan(q,[{key:'APP-11',label:'BR-001-A1'}]),[{key:'APP-11',label:'BR-001-A1'}]);
 assert.equal(order.project(fixture(),{complete:false})[1].completionBlocked,true);
});
test('late testing and deployment apply independently within each BR',()=>{
 const r=[mk('APP-1','Epic','BR-001-D1','new','','2026-12-01T10:00:00Z','BR-001: login'),mk('APP-2','Task','BR-001-A1','new','APP-1','2026-12-01T10:00:00Z','Implement login API'),mk('APP-3','Task','BR-001-B1','new','APP-1','2026-12-01T10:00:00Z','Regression testing'),mk('APP-4','Task','BR-001-C1','new','APP-1','2026-12-01T10:00:00Z','Deploy production release')];assert.deepEqual(order.validatePlan(r,[]),[]);r[1].labels=['BR-001-B1'];r[2].labels=['BR-001-A1'];assert.throws(()=>order.validatePlan(r,[]),/phase order/);
});

test('approved dependency labels are inherited and existing Jira links preserved',()=>{
 const r=fixture(),p=[{blockedKey:'APP-20',prerequisiteKey:'APP-10',reason:'Dashboard requires login'}];
 assert.deepEqual(order.validatePlan(r,[],p),[]);
 const d=order.validateDependencies(r,p)[0];r[5].labels.push(d.label);
 assert.equal(orderBlocked(r,'APP-21'),true);
 r.slice(0,5).forEach(x=>x.statusCategory='done');assert.equal(orderBlocked(r,'APP-21'),false);
 assert.throws(()=>order.validateDependencies(r,p),/existing/);
 assert.throws(()=>order.validateDependencies(r,[{blockedKey:'APP-21',prerequisiteKey:'APP-10',reason:'invalid child'}]),/Invalid/);
});
test('dependency cycles and conflicts with implicit phase order fail closed',()=>{
 const r=fixture();r[0].dependsOn=['APP-20'];r[5].dependsOn=['APP-10'];
 assert.throws(()=>order.validatePlan(r,[]),/Circular/);
 assert.equal(orderBlocked(r,'APP-21'),true);assert.equal(orderBlocked(r,'APP-11'),true);
 const q=fixture();q[1].dependsOn=['APP-12'];assert.throws(()=>order.validatePlan(q,[]),/Circular/);
 const k=fixture();k[0].dependsOn=['APP-11'];assert.deepEqual(order.validatePlan(k,[]),[]);assert.equal(orderBlocked(k,'APP-11'),false);
});
test('AI proposals cannot introduce a dependency cycle or unknown root',()=>{
 const r=fixture();r[0].dependsOn=['APP-20'];
 assert.throws(()=>order.validatePlan(r,[],[{blockedKey:'APP-20',prerequisiteKey:'APP-10',reason:'Circular'}]),/Circular/);
 assert.throws(()=>order.validatePlan(r,[],[{blockedKey:'APP-20',prerequisiteKey:'APP-999',reason:'Unknown root'}]),/Invalid/);
});
test('task-only dependency blocks downstream tasks, not unrelated initial work',()=>{
 const r=fixture();r[2].dependsOn=['APP-21'];assert.equal(orderBlocked(r,'APP-11'),false);assert.equal(orderBlocked(r,'APP-12'),true);
 r[6].statusCategory='done';assert.equal(orderBlocked(r,'APP-12'),false);
 r[2].statusCategory='done';assert.equal(orderBlocked(r,'APP-13'),false);
 r[6].statusCategory='new';assert.equal(orderBlocked(r,'APP-13'),true);
});
test('missing dependency visibility blocks even completed downstream chain; independent BR unaffected',()=>{
 const r=fixture();r[1].dependsOn=['OTHER-999'];assert.equal(orderBlocked(r,'APP-11'),true);assert.equal(orderBlocked(r,'APP-12'),true);assert.equal(orderBlocked(r,'APP-21'),false);
 assert.throws(()=>order.validatePlan(r,[]),/not visible/);
});

test('every tracked issue advancement uses the same live readiness check; reopening remains possible',async()=>{
 const order=require('../src/jira-completion-order'),issue={key:'APP-10',fields:{issuetype:{name:'Task'}}};const calls=[];
 const gate=async(c,t,key)=>{calls.push(key);throw Error('blocked');};
 await assert.rejects(order.assertTransitionReady({},'token',issue,{to:'Development',statusCategory:'indeterminate'},gate),/blocked/);
 await assert.rejects(order.assertTransitionReady({},'token',issue,{to:'Done',statusCategory:'done'},gate),/blocked/);
 await order.assertTransitionReady({},'token',issue,{to:'To Do',statusCategory:'new'},gate);
 assert.deepEqual(calls,['APP-10','APP-10']);
});

test('orphan repair uses exact publication markers, never duplicate document BR numbers',()=>{
 const rows=fixture();rows[0].labels.push('root-one');rows[5].labels.push('root-two');
 rows[1].parentKey='';rows[1].labels.push('item-one');
 const claim={key:'APP-11',rootKey:'APP-10',marker:'item-one',rootMarker:'root-one'};
 assert.equal(order.rootRepairPlan(rows,[claim])[0].label,'atgv-br-root-APP-10');
 assert.deepEqual(order.rootRepairPlan(rows,[{...claim,marker:'missing'}]),[]);
 assert.deepEqual(order.rootRepairPlan(rows,[claim,{...claim,rootKey:'APP-20',rootMarker:'root-two'}]),[]);
 rows[1].labels.push('atgv-br-root-APP-10');
 assert.equal(order.scopeIndex(rows).membership.get('APP-11'),'APP-10');
 assert.deepEqual(order.validatePlan(rows,[]),[]);
 rows[1].parentKey='APP-20';
 assert.equal(order.scopeIndex(rows).errors.has('APP-11'),true);
 assert.deepEqual(order.rootRepairPlan(rows,[claim]),[]);
});

test('AI label repair uses verified BR prefix and preserves existing scoped legacy anchors',()=>{
 const r=fixture();r[1].labels=[];r[6].labels.push('A1');
 const context=order.planContext(r);
 const fixed=order.normalizeProposal(context,[{key:'APP-11',label:'BR-002-A1'},{key:'APP-21',label:'BR-001-B2'}]);
 assert.deepEqual(fixed,[{key:'APP-11',label:'BR-001-A1'},{key:'APP-21',label:'BR-002-A1'}]);
 assert.equal(order.validatePlan(r,fixed).length,2);
});
test('invalid duplicate AI order retries without weakening validation',async()=>{
 const r=fixture();r[1].labels=[];let attempts=0;
 const result=await order.reviewWithRetry(r,async({feedback})=>{
  attempts++;
  if(attempts===1)return {items:[{key:'APP-11',label:'BR-001-A2'}]};
  assert.match(feedback,/duplicate/i);
  return {items:[{key:'APP-11',label:'BR-001-A1'}]};
 });
 assert.equal(attempts,2);assert.equal(result.planned[0].label,'BR-001-A1');
});


test('automatic order repair restores a unique missing slot and migrates legacy labels without changing assignment',()=>{
 const r=fixture();r[1].labels=['atgv-role-ux-designer'];r[1].assigneeId='designer';r[2].labels=['A2','atgv-role-ux-designer'];
 assert.deepEqual(order.repairOrderPlan(r),[{key:'APP-12',label:'BR-001-A2',rootKey:'APP-10'},{key:'APP-11',label:'BR-001-A1',rootKey:'APP-10'}]);
 assert.equal(r[1].assigneeId,'designer');assert.deepEqual(r[1].labels,['atgv-role-ux-designer']);
});
test('automatic repair recovers an unlabeled aggregate root only after its children',()=>{
 const r=fixture();r[0].labels=[];
 assert.deepEqual(order.repairOrderPlan(r),[{key:'APP-10',label:'BR-001-B3',rootKey:'APP-10'}]);
});
test('automatic repair leaves ambiguous, duplicate, and conflicting dependency cases blocked',()=>{
 const r=fixture();r[1].labels=[];r[2].labels=[];assert.deepEqual(order.repairOrderPlan(r),[]);
 const q=fixture();q[1].labels=['A2'];assert.deepEqual(order.repairOrderPlan(q),[]);
 const p=fixture();p[1].labels=[];p[1].dependsOn=['APP-12'];assert.deepEqual(order.repairOrderPlan(p),[]);
 const c=fixture();c[1].labels=['BR-001-A1','B1'];assert.deepEqual(order.repairOrderPlan(c),[]);
});
test('automatic repair does not unblock genuine prerequisites or overwrite unrelated labels',()=>{
 const r=fixture();r[2].labels=['A2','atgv-role-ux-designer'];r[1].statusCategory='new';
 const plans=order.repairOrderPlan(r);assert.equal(plans.length,1);
 r[2].labels=['BR-001-A2','atgv-role-ux-designer'];
 assert.equal(orderBlocked(r,'APP-12'),true);assert.equal(orderBlocked(r,'APP-11'),false);
});

test('AI-reviewed feature lanes allow Developer A while Design B is incomplete',()=>{
 const r=[
  mk('APP-10','Epic','BR-001-D1','new','','2026-12-01T10:00:00Z','BR-001: account'),
  mk('APP-11','Task','BR-001-A1','done','APP-10'),
  mk('APP-12','Task','BR-001-A2','new','APP-10'),
  mk('APP-13','Task','BR-001-B1','new','APP-10'),
  mk('APP-14','Task','BR-001-B2','new','APP-10'),
  mk('APP-15','Task','BR-001-C1','new','APP-10')
 ];
 const proposal=[{blockedKey:'APP-13',prerequisiteKey:'APP-11',reason:'Development A requires Design A'},{blockedKey:'APP-14',prerequisiteKey:'APP-12',reason:'Development B requires Design B'}];
 assert.deepEqual(order.validatePlan(r,[],proposal),[]);
 for(const d of order.validateDependencies(r,proposal))r.find(row=>row.key===d.blockedKey).labels.push(d.label);
 assert.equal(orderBlocked(r,'APP-13'),false);
 assert.equal(orderBlocked(r,'APP-14'),true);
 assert.equal(orderBlocked(r,'APP-15'),true);
 r[3].statusCategory='done';r[2].statusCategory='done';
 assert.equal(orderBlocked(r,'APP-14'),false);
 assert.equal(orderBlocked(r,'APP-15'),true);
 r[4].statusCategory='done';assert.equal(orderBlocked(r,'APP-15'),false);
 r[1].statusCategory='new';assert.equal(orderBlocked(r,'APP-13'),true);assert.equal(orderBlocked(r,'APP-15'),true);
});
test('AI task dependency overrides cannot cross BR roots or introduce a cycle',()=>{
 const r=fixture();
 assert.throws(()=>order.validatePlan(r,[],[{blockedKey:'APP-13',prerequisiteKey:'APP-21',reason:'Wrong BR'}]),/Invalid/);
 assert.throws(()=>order.validatePlan(r,[],[{blockedKey:'APP-11',prerequisiteKey:'APP-12',reason:'Cycle'}]),/Circular/);
});

test('scoped AI repairs duplicate and missing labels without changing another BR',()=>{
 const rows=[
  mk('APP-10','Epic','BR-001-A4','new','','2026-12-01T10:00:00Z','BR-001 Login'),
  mk('APP-11','Task','BR-001-A1','done','APP-10','2026-12-01T10:00:00Z','Plan login'),
  mk('APP-12','Task','BR-001-A1','new','APP-10','2026-12-01T10:00:00Z','Design login'),
  mk('APP-13','Task','','new','APP-10','2026-12-01T10:00:00Z','Implement login'),
  mk('APP-20','Epic','BR-002-A3','new','','2026-12-01T11:00:00Z','BR-002 Approval'),
  mk('APP-21','Task','','new','APP-20'),mk('APP-22','Task','','new','APP-20')
 ];
 const scope=order.scopedRepairContexts(rows).find(s=>s.rootKey==='APP-10');
 assert.equal(scope.context.find(r=>r.key==='APP-10').lockedLabel,'BR-001-A4');
 const proposal=[{key:'APP-11',label:'BR-001-A1'},{key:'APP-12',label:'BR-001-A2'},{key:'APP-13',label:'BR-001-A3'}];
 const plan=order.validateScopedRepair(rows,scope,proposal);
 assert.equal(plan.length,3);
 assert.throws(()=>order.validateScopedRepair(rows,scope,[...proposal.slice(0,2),{key:'APP-13',label:'BR-002-A1'}]));
 assert.throws(()=>order.validateScopedRepair(rows,scope,[...proposal.slice(0,2),{key:'APP-13',label:'BR-001-A2'}]));
 const fixed=rows.map(row=>{const p=plan.find(x=>x.key===row.key);return p?{...row,labels:[p.label]}:row;});
 assert.equal(orderBlocked(fixed,'APP-12'),false);
 assert.equal(orderBlocked(fixed,'APP-13'),true);
 assert.equal(orderBlocked(fixed,'APP-21'),true);
 const large=rows.concat(Array.from({length:510},(_,i)=>({key:'OTHER-'+i,type:'Bug',labels:[]})));
 assert.equal(order.scopedRepairContexts(large).length,2);
});

test('inverted aggregate labels are repaired deterministically using existing slots',()=>{
 const rows=[mk('TC-1211','Epic','BR-001-A1','new','','2026-12-01T10:00:00Z','BR-001: Example'),mk('TC-1212','Task','BR-001-A2','new','TC-1211')];
 assert.match(order.orderProblems(rows)['TC-1211'].join(' '),/Aggregate parent/);
 const plan=order.repairOrderPlan(rows);assert.deepEqual(plan,[{key:'TC-1212',label:'BR-001-A1',rootKey:'TC-1211'},{key:'TC-1211',label:'BR-001-A2',rootKey:'TC-1211'}]);
 const updated=rows.map(row=>({...row,labels:[plan.find(p=>p.key===row.key).label]}));
 assert.deepEqual(order.validatePlan(updated,[]),[]);assert.deepEqual(order.orderProblems(updated),{});
});
