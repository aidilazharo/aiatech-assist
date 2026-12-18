'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const workflow=require('../src/br-workflow'),preview=require('../src/ba-independent-jira-preview'),profiles=require('../src/my-work-role-prompts');
const requirement={title:'Access',objective:'Provide access',scope:'User access',acceptanceCriteria:'Given an authorized user, when login succeeds, then access is granted.',features:[{id:'F-1',title:'Login',description:'Login functionality',stories:[{id:'S-1',title:'Sign in',description:'Sign in',tasks:[{id:'T-1',title:'Discuss next action',description:'Coordinate undefined work'},{id:'T-2',title:'Implement login',description:'Build login',roleId:'developer'},{id:'T-3',title:'Review options',description:'Clarify routing',roleId:'unknown-model-role'}]}]}]};
test('generated tasks normalize known roles and send unclassified model output to PM',()=>{
 const br=workflow.parseGenerated(JSON.stringify({requirements:[requirement]}))[0];
 assert.deepEqual(br.features[0].stories[0].tasks.map(t=>t.roleId),['project-manager','software-developer','project-manager']);
});
test('new independent preview routes old unclassified tasks without changing historical plan bindings',()=>{
 const br=structuredClone(requirement);delete br.features[0].stories[0].tasks[2].roleId;
 const state={id:'BR-CYCLE',projectId:'1',ownerId:'owner',source:{name:'approved.pdf'},answers:{},review:{confirmed:true},requirements:[{...br,id:'BR-CYCLE/R-001'}],automaticGeneralization:true,jiraRoleCoverageVersion:2};
 const old=preview.prepare(state),next=preview.prepare({...state,jiraRoleCoverageVersion:3});
 const fallback=next.items.find(i=>i.kind==='Task'&&i.path.endsWith('/T-1'));
 assert.equal(fallback.roleLabel,'atgv-role-project-manager');
 assert.equal(old.items.find(i=>i.kind==='Task'&&i.path.endsWith('/T-1')).roleLabel,undefined);
 assert.equal(old.binding,preview.prepare(state).binding);
 assert.notEqual(old.binding,next.binding);
});
test('built-in personas provide specific expertise even without the activated library',()=>{
 assert.equal(Object.keys(profiles.ROLES).length,18);
 for(const [id,role] of Object.entries(profiles.ROLES))assert.ok(profiles.expertPersona(id).includes(role.guidance));
 assert.match(profiles.expertPersona('business-analyst'),/uploaded BR documents are approved source inputs/i);
 assert.match(profiles.expertPersona('project-manager'),/role triage/i);
});
test('independent upload uses active library persona and new role policy is versioned',()=>{
 const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const store=fs.readFileSync(path.join(__dirname,'../src/ba-independent-cycle-store.js'),'utf8');
 assert.match(host,/sdlcCatalog\.rolePersona\(workspace,roleId\)/);
 assert.match(host,/baPersona=await roleSkillPrompt\('business-analyst',\{includeArtifactHub:false\}\)/);
 assert.match(store,/next\.jiraRoleCoverageVersion=3/);
});
