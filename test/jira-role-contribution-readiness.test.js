'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assertRoleContributionReady}=require('../src/jira-completion-order');
const base={completionBrRoot:'TC-1',completionBlocked:false,completionBlockers:[],completionWaitingDependencies:[],statusCategory:'indeterminate'};
const root={...base,key:'TC-1',completionBlocked:true,completionBlockers:['Prerequisites must be completed: TC-2, TC-3'],completionWaitingDependencies:['TC-2','TC-3']};
const ux={...base,key:'TC-2'},other={...base,key:'TC-3',completionOrder:'BR-001-A1'};
const waiting=(row,key)=>({...row,completionBlocked:true,completionBlockers:['Prerequisites must be completed: '+key],completionWaitingDependencies:[key]});
test('approved UI/UX contribution does not require the aggregate Epic to be closable',()=>{
 assert.equal(assertRoleContributionReady([root,ux,other],root.key,[ux.key]),true);
});
test('actual cross-role prerequisites remain mandatory',()=>{
 assert.throws(()=>assertRoleContributionReady([root,waiting(ux,other.key),other],root.key,[ux.key]),/TC-3/);
});
test('internal role waits allow a single role contribution but structural blockers do not',()=>{
 const second=waiting({...base,key:'TC-4'},ux.key);
 assert.equal(assertRoleContributionReady([root,ux,other,second],root.key,[ux.key,second.key]),true);
 assert.throws(()=>assertRoleContributionReady([root,{...ux,completionBlocked:true,completionBlockers:['Circular dependencies']},other],root.key,[ux.key]),/Circular/);
 assert.throws(()=>assertRoleContributionReady([root,{...ux,statusCategory:'done',status:'Cancelled'},other],root.key,[ux.key]),/cancelled/);
});
