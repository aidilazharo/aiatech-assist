'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {normalizeRows}=require('../src/confluence-user-database');
const source=fs.readFileSync(require.resolve('../src/my-work-presence'),'utf8');
function fixture({email='person@example.test',failDatabase=false,existing=[]}={}){
 const state={page:null,db:existing.map(row=>({...row,roles:[...row.roles]})),writes:0,dbWrites:0,versions:[],versionWrites:0};
 const config={get:key=>({'jira.email':email,'jira.baseUrl':'https://example.atlassian.net'}[key]||'')};
 const me={accountId:'account-123',displayName:'Verified Person',emailAddress:email,active:true};
 const clients={
  baseAtlassian:()=> 'https://example.atlassian.net',baseConfluence:()=> 'https://example.atlassian.net/wiki',
  getConfluenceSpace:async()=>({id:'55',key:'SPACE'}),
  getConfluencePage:async()=>state.page,
  requestJson:async url=>{
   if(url.includes('/myself'))return me;
   if(url.includes('/api/v2/pages?'))return {results:state.page?[state.page]:[]};
   if(url.includes('/search/jql'))return {issues:[],isLast:true};
   throw Error('Unexpected route '+url);
  },
  writeConfluence:async(_config,_token,{title,bodyHtml})=>{
   state.writes++;state.page={id:'77',title,status:'current',body:{storage:{value:bodyHtml}},version:{number:state.writes}};return state.page;
  }
 };
 class Database{
  async readVersions(){return {rows:state.versions};}
  async reportVersion(_databaseId,id,version){state.versionWrites++;const row={id,version,reportedAt:new Date().toISOString()};state.versions=[...state.versions.filter(item=>item.id!==id),row];return row;}
  async read(){return {db:state.db.length?{id:'88'}:null,rows:state.db};}
  async upsert(rows){state.dbWrites++;if(failDatabase)throw Error('HTTP 403');state.db=normalizeRows([...state.db,...rows]).rows;return {databaseId:'88',rows:state.db};}
 }
 const module={exports:{}};
 vm.runInNewContext(source,{module,exports:module.exports,require:name=>{
  if(name==='./clients')return clients;
  if(name==='./remote-actions')return {validProjectKey:key=>key};
  if(name==='./utils')return {htmlToText:s=>String(s).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()};
  if(name==='./confluence-user-database')return {ConfluenceUserDatabase:Database,normalizeRows};
  if(name==='./my-work-role-prompts')return {ROLES:{'software-developer':{name:'Developer'},'ux-designer':{name:'UI/UX Designer'}}};
  throw Error('Unexpected require '+name);
 }});
 return {state,config,presence:module.exports,me};
}
test('first-time authenticated user automatically registers without a prompt',async()=>{
 const {state,config,presence}=fixture();
 const result=await presence.visit(config,'token',{projectKey:'TC'});
 assert.equal(result.registrationConfirmed,true);assert.equal(result.syncComplete,true);
 assert.equal(result.rows.length,1);assert.equal(result.rows[0].id,'account-123');
 assert.equal(result.rows[0].tasks,'No assigned task');assert.equal(state.writes,1);assert.equal(state.db.length,1);
 await presence.visit(config,'token',{projectKey:'TC'});
 assert.equal(state.writes,1);assert.equal(state.db.length,1);
});
test('inactive or changed project identity is never registered',async()=>{
 const {state,config,presence,me}=fixture();
 me.active=false;
 await assert.rejects(presence.visit(config,'token',{projectKey:'TC'}),/inactive/);
 me.active=true;
 await assert.rejects(presence.visit(config,'token',{projectKey:'TC',assertActive:()=>{throw Error('Project changed');}}),/Project changed/);
 assert.equal(state.writes,0);assert.equal(state.dbWrites,0);
});
test('confirmed user is saved, subsequent visits merge roles without prompting',async()=>{
 const {state,config,presence}=fixture();
 const first=await presence.visit(config,'token',{projectKey:'TC',roleId:'software-developer'});
 assert.equal(first.registrationConfirmed,true);assert.equal(first.syncComplete,true);assert.equal(first.rows[0].id,'account-123');
 const second=await presence.visit(config,'token',{projectKey:'TC',roleId:'ux-designer'});
 assert.equal(second.rows.length,1);assert.ok(second.rows[0].roles.includes('Developer'));assert.ok(second.rows[0].roles.includes('UI/UX Designer'));
 assert.equal(state.db.length,1);
});
test('database failure reports partial synchronization, not full success',async()=>{
 const {state,config,presence}=fixture({failDatabase:true});
 const result=await presence.visit(config,'token',{projectKey:'TC'});
 assert.equal(state.writes,1);assert.equal(result.syncComplete,false);assert.match(result.registryWarning,/Database v2 sync needs attention/);
});
test('existing database-only user is mirrored to page without a second confirmation',async()=>{
 const {state,config,presence}=fixture({existing:[{id:'account-123',name:'Verified Person',email:'person@example.test',roles:['Developer'],tasks:'No assigned task'}]});
 const result=await presence.visit(config,'token',{projectKey:'TC'});
 assert.equal(result.rows.length,1);assert.equal(state.writes,1);assert.equal(result.syncComplete,true);
});
test('account ID can register even when email is not available',async()=>{
 const {config,presence}=fixture({email:''});
 const result=await presence.visit(config,'token',{projectKey:'TC'});
 assert.equal(result.rows[0].id,'account-123');assert.equal(result.syncComplete,true);
});

test('email-only existing profile prefills saved full name and email and links one account',async()=>{
 const {state,config,presence}=fixture({existing:[{id:'',name:'Saved Full Name',email:'person@example.test',roles:['Developer'],tasks:'No assigned task'}]});
 const result=await presence.visit(config,'token',{projectKey:'TC'});
 assert.equal(result.rows.length,1);assert.equal(result.rows[0].id,'account-123');assert.equal(result.rows[0].name,'Saved Full Name');assert.equal(state.db.length,1);
});
test('registered identity retains its stored full name and email',async()=>{
 const {config,presence}=fixture({existing:[{id:'account-123',name:'Saved Full Name',email:'person@example.test',roles:[],tasks:'No assigned task'}]});
 const result=await presence.visit(config,'token',{projectKey:'TC',roleId:'software-developer'});
 assert.equal(result.rows[0].name,'Saved Full Name');assert.equal(result.rows[0].email,'person@example.test');
});
test('same email linked to another account is never claimed',async()=>{
 const {state,config,presence}=fixture({existing:[{id:'other-123',name:'Other Person',email:'person@example.test',roles:[],tasks:'No assigned task'}]});
 await assert.rejects(presence.visit(config,'token',{projectKey:'TC'}),/different verified Atlassian account/);
 assert.equal(state.writes,0);assert.equal(state.dbWrites,0);
});
test('project opening, role visits and refresh use automatic registration without a modal',()=>{
 const host=fs.readFileSync(require.resolve('../src/lib/runtime/extension-runtime.js'),'utf8');
 const activate=host.slice(host.indexOf('async function activateProject('),host.indexOf('async function reconcileStartupPublishedJira('));
 assert.match(activate,/queueMyWorkPresence\(\)/);
 const visit=host.slice(host.indexOf('async function confirmedRosterVisit('),host.indexOf('function queueMyWorkPresence('));
 assert.match(visit,/myWorkPresence\.visit/);
 assert.doesNotMatch(visit,/confirmRegistration|showInformationMessage/);
 assert.match(host,/queueMyWorkPresence\(msg\.roleId\)/);
 assert.match(host,/result=await confirmedRosterVisit\(config,token,projectId,key,roleId\)/);
});
test('verified user reports actual installed version and later changes, without altering other users',async()=>{
 const {state,config,presence}=fixture({existing:[{id:'other-123',name:'Other Person',email:'other@example.test',roles:[],tasks:'No assigned task'}]});
 state.versions.push({id:'other-123',version:'0.1.20',reportedAt:'2026-01-01T00:00:00.000Z'});
 const options={projectKey:'TC'};
 let result=await presence.visit(config,'token',{...options,installedVersion:'0.1.38'});
 assert.equal(result.rows.find(row=>row.id==='account-123').atgvVersion,'0.1.38');
 assert.equal(result.rows.find(row=>row.id==='other-123').atgvVersion,'0.1.20');
 result=await presence.visit(config,'token',{projectKey:'TC',installedVersion:'0.1.36'});
 assert.equal(result.rows.find(row=>row.id==='account-123').atgvVersion,'0.1.36');
 assert.equal(result.rows.find(row=>row.id==='other-123').atgvVersion,'0.1.20');
});
test('unverified or inactive users never report their installed version',async()=>{
 const {state,config,presence,me}=fixture();
 me.active=false;
 await assert.rejects(presence.visit(config,'token',{projectKey:'TC',installedVersion:'0.1.38'}),/inactive/);
 assert.equal(state.versionWrites,0);
});
test('Overview renders ATGV version and host reads installed package version',()=>{
 const host=fs.readFileSync(require.resolve('../src/lib/runtime/extension-runtime.js'),'utf8');
 const ui=fs.readFileSync(require.resolve('../media/start.js'),'utf8');
 assert.match(host,/installedVersion:require\('\.\.\/\.\.\/\.\.\/package\.json'\)\.version/);
 assert.match(ui,/label:'ATGV Version'/);
 assert.match(ui,/atgvVersionLabel:user\.atgvVersion\?'v'\+user\.atgvVersion:'Unknown'/);
});

test('roster renders a dedicated email column and reads both legacy layouts',()=>{
 const {presence}=fixture();
 const person={id:'account-123',name:'Verified Person',email:'person@example.test',roles:['Developer'],tasks:'TC-1 (To Do)'};
 const rendered=presence.renderRows([person]);
 assert.match(rendered,/<th>Name<\/th><th>Email<\/th><th>Roles<\/th><th>JIRA Task<\/th><th>Jira Account ID<\/th>/);
 assert.match(rendered,/<td>Verified Person<\/td><td>person@example\.test<\/td>/);
 assert.doesNotMatch(rendered,/<small>/);
 assert.deepEqual(presence.extractRows(rendered),[person]);
 const old='<table><tbody><tr data-atgv-account="account-123"><td>Verified Person<p><small>person@example.test</small></p></td><td>Developer</td><td>TC-1 (To Do)</td>';
 assert.deepEqual(presence.extractRows(old+'<td><code>account-123</code></td></tr></tbody></table>'),[person]);
 assert.deepEqual(presence.extractRows(old+'</tr></tbody></table>'),[person]);
 const withoutEmail={...person,email:''};
 assert.deepEqual(presence.extractRows(presence.renderRows([withoutEmail])),[withoutEmail]);
});
test('an unchanged registered user migrates the legacy page once on the next authorized visit',async()=>{
 const {state,config,presence}=fixture();
 state.page={id:'77',title:'ATGV My Work Users - TC',status:'current',version:{number:1},body:{storage:{value:'<p>ATGV My Work user register.</p><table><tbody><tr><th>Name</th><th>Roles</th><th>JIRA Task</th><th>Jira Account ID</th></tr><tr><td>Verified Person<p><small>person@example.test</small></p></td><td>Developer</td><td>No assigned task</td><td><code>account-123</code></td></tr></tbody></table>'}}};
 const options={projectKey:'TC',roleId:'software-developer'};
 const result=await presence.visit(config,'token',options);
 assert.equal(state.writes,1);
 assert.match(state.page.body.storage.value,/<th>Email<\/th>/);
 assert.equal(result.rows[0].id,'account-123');
 assert.equal(result.rows[0].email,'person@example.test');
 await presence.visit(config,'token',options);
 assert.equal(state.writes,1);
});
