'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {roleName,resolveIssueRole}=require('../media/ba-jira-epics');
const {scanProject}=require('../src/jira-project-inventory');
const {roleForIssue}=require('../src/pm-jira-assignment');
const {requireRole}=require('../src/jira-role-eligibility');
test('specific issue types infer roles without assignee or summary guesses',()=>{
 for(const [type,role] of [['UAT Test Case','UAT Tester'],['QA Test Case','QA Engineer'],['Development Task','Developer'],['UI/UX Design','UI/UX Designer'],['Solution Architecture','Solution Architect'],['Business Requirement','Business Analyst'],['Project Coordination','Project Manager']])
  assert.equal(roleName({type,labels:[],assignee:'Unassigned'}),role);
 assert.equal(roleName({type:'Task',summary:'UAT test',labels:[]}),'Not specified');
 assert.equal(roleName({type:'UAT Test Case',labels:['atgv-role-qa-engineer']}),'Needs role review');
 assert.equal(resolveIssueRole({type:'UAT Test Case',labels:['atgv-role-uat-tester']}).status,'label');
 assert.equal(roleForIssue({key:'TC-1',type:'UAT Test Case',labels:[]},{}),'UAT Tester');
 assert.throws(()=>requireRole({fields:{project:{key:'TC'},issuetype:{name:'UAT Test Case'},labels:[]}},'software-developer','TC'),/another SDLC role/);
});
test('sync repairs missing UAT label only with Jira edit permission and leaves assignee untouched',async()=>{
 const calls=[],pages=[],fields={project:{key:'TC'},issuetype:{name:'UAT Test Case'},labels:['existing'],assignee:{accountId:'person'},updated:'before'};
 const config={get:k=>k==='jira.baseUrl'?'https://example.atlassian.net':k==='jira.email'?'test@example.org':''};
 await scanProject({config,token:'private',projectKey:'TC',onPage:p=>pages.push(p),request:async(url,opts)=>{
  calls.push({url,opts});
  if(url.endsWith('/search/jql'))return {issues:[{key:'TC-1',fields}],isLast:true};
  if(url.includes('/mypermissions?'))return {permissions:{EDIT_ISSUES:{havePermission:true}}};
  if(opts.method==='PUT'){
   assert.deepEqual(opts.data,{update:{labels:[{add:'atgv-role-uat-tester'}]}});
   fields.labels.push('atgv-role-uat-tester');fields.updated='after';return {};
  }
  return {key:'TC-1',fields};
 }});
 assert.equal(calls.filter(c=>c.opts.method==='PUT').length,1);
 assert.equal(pages[0].issues[0].assigneeId,'person');
 assert.deepEqual(pages[0].issues[0].labels,['existing','atgv-role-uat-tester']);
});
test('read-only Jira connection displays inferred role without writing',async()=>{
 const config={get:k=>k==='jira.baseUrl'?'https://example.atlassian.net':''};
 const pages=[];
 await scanProject({config,token:'private',projectKey:'TC',onPage:p=>pages.push(p),request:async(url,opts)=>{
  assert.notEqual(opts.method,'PUT');
  if(url.includes('/mypermissions?'))return {permissions:{EDIT_ISSUES:{havePermission:false}}};
  return {issues:[{key:'TC-1',fields:{project:{key:'TC'},issuetype:{name:'UAT Test Case'},labels:[]}}],isLast:true};
 }});
 assert.equal(roleName(pages[0].issues[0]),'UAT Tester');
 assert.deepEqual(pages[0].issues[0].labels,[]);
});
