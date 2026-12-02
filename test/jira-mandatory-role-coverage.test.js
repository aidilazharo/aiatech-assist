'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const display=require('../media/ba-jira-epics');
const routing=require('../src/jira-role-routing');
const eligibility=require('../src/jira-role-eligibility');
test('shared Jira parents display descendant roles and verified legacy mappings without granting ownership',()=>{
 const rows=display.displayRoles([{key:'TC-1',type:'Epic',roleScopes:{'solution-architect':{count:1}}},{key:'TC-2',type:'Story',parentKey:'TC-1'},{key:'TC-3',type:'Subtask',parentKey:'TC-2',labels:['atgv-role-ux-designer']},{key:'TC-4',type:'Task',parentKey:'TC-2',roleMappingVerified:true,taskRole:'software-developer'},{key:'TC-5',type:'Task',parentKey:'TC-2'},{key:'TC-6',type:'Task',labels:['atgv-role-ux-designer','atgv-role-software-developer']}]);
 assert.deepEqual(rows[0].roleNames,['Developer','Solution Architect','UI/UX Designer']);
 assert.deepEqual(rows[1].roleNames,['Developer','UI/UX Designer']);
 assert.equal(rows[4].roleName,'Role repair required');
 assert.equal(rows[5].roleName,'Needs role review');
 assert.equal(rows[0].mine,undefined);
});
test('all 18 canonical roles are available and ambiguous work is not assigned by guesswork',()=>{
 assert.equal(routing.roleChoices().length,18);
 for(const [title,role] of [['Product backlog','product-owner'],['Sprint retrospective','scrum-master'],['Incident triage','operations-support'],['Code review','technical-lead'],['Budget approval','business-owner'],['Machine learning model evaluation','ai-ml-engineer'],['Compliance review','compliance-officer']])assert.equal(routing.resolveRole({kind:'Task',title}),role);
 assert.equal(routing.resolveRole({kind:'Task',title:'Code   review: login change'}),'technical-lead');
 assert.equal(routing.resolveRole({kind:'Task',title:'Code the login endpoint'}),'software-developer');
 assert.equal(routing.resolveRole({kind:'Task',title:'Discuss improvements'}),'');
});
test('unknown Jira role cannot be claimed; verified matching role can',()=>{
 const issue={fields:{project:{key:'TC'},issuetype:{name:'Task'},labels:[]}};
 assert.throws(()=>eligibility.requireRole(issue,'ux-designer','TC'),/role is not verified/);
 issue.fields.labels=['atgv-role-ux-designer'];
 assert.equal(eligibility.requireRole(issue,'ux-designer','TC'),'atgv-role-ux-designer');
 assert.throws(()=>eligibility.requireRole(issue,'software-developer','TC'),/another SDLC role/);
});
