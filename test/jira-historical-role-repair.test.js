'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const repair=require('../src/jira-historical-role-repair');
function fixture(){
 const rows=[
  {key:'TC-1',id:'1',type:'Epic',summary:'BR-001: User access',labels:['marker','atgv-role-project-manager'],updated:'1'},
  {key:'TC-2',id:'2',type:'Story',parentKey:'TC-1',summary:'User access story',labels:[],updated:'1'},
  {key:'TC-3',id:'3',type:'Subtask',parentKey:'TC-2',summary:'Discuss improvements',labels:['keep'],updated:'1',assigneeId:'user',status:'To Do'},
  {key:'TC-4',id:'4',type:'Task',parentKey:'TC-2',summary:'Implement login',labels:['keep','atgv-role-ux-designer','atgv-role-software-developer'],updated:'1'},
  {key:'TC-5',id:'5',type:'Task',summary:'Wireframe',labels:[],updated:'1'},
  {key:'TC-6',id:'6',type:'Task',parentKey:'TC-2',summary:'Unclear work',labels:[],updated:'1'}
 ];
 const register={synced:{'BR-001':{key:'TC-1',marker:'marker',issueId:'1'},'BR-001/F-1/S-1/T-2':{key:'TC-4',roleId:'software-developer',issueId:'4'}}};
 const live=new Map(rows.map(r=>[r.key,{key:r.key,id:r.id,fields:{project:{key:'TC'},issuetype:{name:r.type},parent:r.parentKey?{key:r.parentKey}:null,summary:r.summary,description:'Evidence',labels:[...r.labels],updated:r.updated,assignee:r.assigneeId?{accountId:r.assigneeId}:null,status:{name:r.status||'To Do',statusCategory:{key:'new'}}}}]));
 const writes=[];
 const options={items:rows,register,projectKey:'TC',verifyMarker:(_id,row)=>row.labels.includes('marker'),canEdit:async()=>true,readIssue:async key=>structuredClone(live.get(key)),updateLabels:async(key,ops)=>{writes.push({key,ops});const fields=live.get(key).fields;for(const op of ops){if(op.remove)fields.labels=fields.labels.filter(x=>x!==op.remove);if(op.add)fields.labels.push(op.add);}fields.updated='2';},classify:async rows=>JSON.stringify({roles:rows.map(r=>({key:r.key,roleId:'security-engineer',confidence:r.key==='TC-3'?'high':'low'}))})};
 return {options,live,writes};
}
test('repair uses verified hierarchy, evidence and high-confidence AI, preserving ownership and other labels',async()=>{
 const {options,live,writes}=fixture();
 const result=await repair.repair(options);
 assert.deepEqual([...result.changed.keys()],['TC-3','TC-4','TC-6']);
 assert.equal(result.pending,0);
 assert.deepEqual(live.get('TC-3').fields.labels,['keep','atgv-role-security-engineer']);
 assert.equal(live.get('TC-3').fields.assignee.accountId,'user');
 assert.equal(live.get('TC-3').fields.status.name,'To Do');
 assert.deepEqual(live.get('TC-4').fields.labels,['keep','atgv-role-software-developer']);
 assert.deepEqual(live.get('TC-6').fields.labels,['atgv-role-project-manager']);
 assert.equal(live.get('TC-6').fields.assignee,null);
 assert.equal(writes.some(w=>['TC-1','TC-2','TC-5'].includes(w.key)),false);
});
test('repair refuses a concurrent revision and does not edit without permission',async()=>{
 const {options,live,writes}=fixture();
 const denied=await repair.repair({...options,canEdit:async()=>false});
 assert.equal(denied.changed.size,0);assert.equal(writes.length,0);
 const result=await repair.repair({...options,classify:async rows=>{live.get('TC-3').fields.updated='3';return options.classify(rows);}});
 assert.equal(result.changed.has('TC-3'),false);assert.equal(writes.some(w=>w.key==='TC-3'),false);
});
test('AI result cannot introduce a foreign issue or assign an unsupported role',()=>{
 assert.throws(()=>repair.parseProposal(JSON.stringify({roles:[{key:'TC-99',roleId:'software-developer',confidence:'high'}]}),new Set(['TC-3'])),/Unexpected/);
 assert.equal(repair.parseProposal(JSON.stringify({roles:[{key:'TC-3',roleId:'fake',confidence:'high'}]}),new Set(['TC-3'])).size,0);
});

test('PM fallback does not replace an existing assignment when classification is inconclusive',async()=>{
 const {options,live}=fixture();
 const result=await repair.repair({...options,classify:async()=>JSON.stringify({roles:[]})});
 assert.equal(result.changed.has('TC-3'),false);
 assert.equal(live.get('TC-3').fields.assignee.accountId,'user');
 assert.deepEqual(live.get('TC-3').fields.labels,['keep']);
 assert.deepEqual(live.get('TC-6').fields.labels,['atgv-role-project-manager']);
});
