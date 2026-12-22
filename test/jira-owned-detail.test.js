'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const helper=require('../src/jira-owned-detail');
const marker='atgv-'+'a'.repeat(24);
const owned={key:'TC-1715',id:'91',type:'Epic',reporterId:'owner',parentKey:'',labels:[marker],verifiedOwnedPublication:true};
const issue={id:'91',key:owned.key,fields:{project:{key:'TC'},reporter:{accountId:'owner'},issuetype:{name:'Epic'},labels:[marker],summary:'Own issue',subtasks:[{key:'TC-1716',fields:{summary:'Other issue'}}]}};
test('owned Jira detail verifies live reporter, project, hierarchy and unique marker',()=>{
 assert.equal(helper.verified(issue,owned,'TC','owner'),true);
 for(const altered of [
  {...issue,id:'92'}, {...issue,key:'TC-2'},
  {...issue,fields:{...issue.fields,project:{key:'OTHER'}}},
  {...issue,fields:{...issue.fields,reporter:{accountId:'other'}}},
  {...issue,fields:{...issue.fields,parent:{key:'TC-3'}}},
  {...issue,fields:{...issue.fields,labels:[marker,'atgv-'+'b'.repeat(24)]}},
  {...issue,fields:{...issue.fields,issuetype:{name:'Task'}}}
 ])assert.equal(helper.verified(altered,owned,'TC','owner'),false);
 assert.equal(helper.verified(issue,{...owned,verifiedOwnedPublication:false},'TC','owner'),false);
});
test('real detail handler allows only verified owned issues and returns read-only scoped data',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
 const start=source.indexOf("case 'roleJiraIssueDetails':{");
 const end=source.indexOf("case 'roleJiraIssueSave':{",start);
 assert.ok(start>=0&&end>start);
 const events=[],writes=[];
 const config={get:k=>({'jira.projectKey':'TC','jira.email':'owner@example.invalid'})[k]||''};
 let role='business-analyst',eligible=true,live=issue;
 const context={activeProject:{id:'demo'},activationEpoch:1,openingOffline:false,requireOpened(){},
  developerGit:{jiraKey:k=>k},effectiveConfig:()=>config,getAtlassianToken:async()=> 'fixture',
  sharedBRVisibility:async()=>{throw Error('Shared BR visibility inventory incomplete');},
  getRoleSettings:async()=>({enabled:['business-analyst']}),baseAtlassian:()=> 'https://example.atlassian.net',
  requestJson:async()=>({accountId:'owner'}),validProjectKey:k=>k,path,
  registry:{fileFor:()=>'/tmp/demo/project.json'},
  jiraProjectInventory:{readOwnedPublished:async opts=>{await opts.assertBinding();return {items:eligible?[owned]:[]};}},
  projectReadCache:{binding:()=> 'binding',readOnlyIssue:x=>x},readRemoteView:()=>null,saveRemoteView:()=>writes.push('cache'),
  jiraReadIssueAllFields:async()=>live,jiraIssueFieldMetadata:()=>assert.fail('must be read-only'),
  jiraAvailableTransitions:()=>assert.fail('must not load transitions'),jiraFieldValues:{editorField:()=>null,canSet:()=>false,richTextValue:()=>''},
  brWorkflow:{load:async()=>({synced:{}})},dashboard:{webview:{postMessage:async m=>events.push(m)}},
  require:id=>{assert.equal(id,'../../jira-owned-detail');return helper;}
 };
 const run=vm.runInNewContext(`(async msg=>{switch('roleJiraIssueDetails'){${source.slice(start,end)}}})`,context);
 const invoke=()=>run({key:'TC-1715',roleId:role,requestId:1});
 await invoke();let result=events.at(-1);assert.equal(result.type,'roleJiraIssueDetails');
 assert.match(result.value.limitedScope,/Read-only/);assert.equal(result.value.coreEditable.summary,false);
 assert.equal(result.value.transitions.length,0);assert.equal(result.value.editors.length,0);assert.equal(result.value.subtasks.length,0);assert.equal(writes.length,0);
 live={...issue,fields:{...issue.fields,reporter:{accountId:'other'}}};await invoke();assert.equal(events.at(-1).type,'roleJiraIssueDetailsError');
 live=issue;eligible=false;await invoke();assert.equal(events.at(-1).type,'roleJiraIssueDetailsError');
 role='software-developer';await invoke();assert.equal(events.at(-1).type,'roleJiraIssueDetailsError');
});
