'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const order=require('../src/jira-completion-order');
test('role work is not blocked by unfinished prerequisites or missing order labels',()=>{
 const rows=[
 {key:'TC-1',type:'Epic',summary:'BR-001 First',created:'2026-01-01',statusCategory:'new'},
 {key:'TC-2',type:'Task',parentKey:'TC-1',statusCategory:'new'},
 {key:'TC-3',type:'Task',parentKey:'TC-1',statusCategory:'new',dependsOn:['TC-2']}
 ];
 const result=order.project(rows);
 assert.equal(result.find(r=>r.key==='TC-3').completionBlocked,false);
 assert.deepEqual(result.find(r=>r.key==='TC-3').completionWaitingDependencies,[]);
 assert.equal(order.project(rows,{complete:false}).find(r=>r.key==='TC-3').completionBlocked,true);
 assert.equal(order.project(rows.map(r=>r.key==='TC-1'?{...r,brHidden:true}:r)).find(r=>r.key==='TC-3').completionBlocked,true);
});
