'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const repair=require('../src/jira-role-task-repair');
const published=require('../src/live-published-br');
const ownership=require('../src/br-ownership');
const order=require('../src/jira-completion-order');
test('versioned CRUD coverage identifies user-facing work without modifying legacy plans',()=>{
 const feature={title:'Product management',description:''};
 const story={title:'Delete product records with confirmation',description:'Confirm before deleting the selected product.'};
 assert.equal(repair.applicable(story,feature).includes('uiux'),false);
 assert.equal(repair.applicable(story,feature,{expandedUX:true}).includes('uiux'),true);
 assert.equal(repair.applicable({title:'Backend API endpoint',description:'Delete database records'},feature,{expandedUX:true}).includes('uiux'),false);
});
test('specialist Jira types survive role projection and readiness tracking',()=>{
 const issue={type:'UI/UX Design',labels:[]};
 assert.equal(published.roleFor(issue), 'ux-designer');
 assert.equal(published.roleFor({...issue,labels:['atgv-role-software-developer']}),'');
 assert.equal(ownership.matchesRoleTask({kind:'Task',roleId:'ux-designer',explicit:true},issue),true);
 assert.equal(ownership.matchesRoleTask({kind:'Task',roleId:'software-developer',explicit:true},issue),false);
 assert.equal(order.tracked(issue),true);
});
