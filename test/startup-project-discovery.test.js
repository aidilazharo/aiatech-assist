'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
function fixture({local=[],deny=false,missing=false,selectedId='',recentIds=[]}={}){
 const a=host.indexOf('async function discoverConfiguredStartupProject(){'),b=host.indexOf('async function resolveOpeningProject(',a);
 assert.ok(a>=0&&b>a);
 const defaults={'jira.baseUrl':'https://example.atlassian.net','jira.email':'test@example.com','jira.projectKey':'TC','confluence.baseUrl':'https://example.atlassian.net/wiki','confluence.spaceKey':missing?'':'TCC1','github.owner':'example','github.repo':'tech-cockpit'};
 const calls=[],created=[];
 const effectiveConfig=p=>({get:k=>{const [group,key]=k.split('.');return p?.settings?.[group]?.[key]||defaults[k];}});
 const registry={list:async()=>local,create:async p=>{created.push(p);local.push(p);return p;}};
 const resolveOpeningProject=async(msg,options)=>{assert.equal(msg.spaceId,'123');assert.equal(options.spaces[0].key,'TCC1');return {id:'tech-cockpit',name:'Tech Cockpit',settings:{}};};
 const validateProjectConnection=async({kind,key})=>{calls.push([kind,key]);if(deny&&kind==='confluence')throw Error('permission denied');return kind==='jira'?{key,id:'456',name:'Tech Cockpit'}:{key,id:'123',name:'Tech Cockpit'};};
 const startupMappingSelection=projects=>require('../src/overview-connections').startupMappingProject(projects,{selectedId,recentIds});
 const run=new Function('startupMappingSelection','registry','getWorkspace','vscode','openingLocked','activeProject','openingFlow','openingGeneration','activationEpoch','effectiveConfig','readToken','globalSecretKey','globalCredentialEndpoint','validateProjectConnection','resolveOpeningProject','normalizeProjectInput',host.slice(a,b)+';return discoverConfiguredStartupProject;')(startupMappingSelection,registry,()=>({}),{workspace:{isTrusted:true}},false,null,{phase:'search'},1,1,effectiveConfig,async()=> 'test-token',()=>'',()=>({}),validateProjectConnection,resolveOpeningProject,x=>x);
 return {run,calls,created};
}
test('Start discovers and registers the exact configured Jira and Confluence keys even when different',async()=>{
 const f=fixture(),project=await f.run();
 assert.deepEqual(f.calls,[['jira','TC'],['confluence','TCC1']]);
 assert.equal(project.settings.jira.projectKey,'TC');
 assert.equal(project.settings.confluence.spaceKey,'TCC1');
 assert.equal(project.settings.confluence.spaceId,'123');
 assert.equal(f.created.length,1);
 assert.equal((await f.run()).id,project.id);
 assert.equal(f.created.length,1,'never duplicate saved project');
 assert.equal(f.calls.length,2,'existing project must not repeat remote discovery');
});
test('Start does not create a project when keys are missing or remote verification fails',async()=>{
 const missing=fixture({missing:true});assert.equal(await missing.run(),null);assert.equal(missing.created.length,0);
 const denied=fixture({deny:true});await assert.rejects(denied.run(),error=>error.startupDiscoveryService==='Confluence'&&/permission denied/.test(error.cause?.message));assert.equal(denied.created.length,0);
});
test('Start does not overwrite a conflicting existing mapping',async()=>{
 const f=fixture({local:[{id:'other',settings:{jira:{projectKey:'OTHER'},confluence:{spaceKey:'TCC1',spaceId:'123'}}},{id:'unrelated',settings:{jira:{projectKey:'DIFFERENT'},confluence:{spaceKey:'UNRELATED',spaceId:'999'}}}]});
 await assert.rejects(f.run(),/different saved Jira mapping/);assert.equal(f.created.length,0);
});

test('Start reuses last opened project without probing extension defaults or creating a duplicate',async()=>{
 const saved={id:'saved',name:'Saved project',settings:{jira:{projectKey:'OTHER'},confluence:{spaceKey:'DOCS'}}};
 const f=fixture({local:[{id:'unrelated'},saved],recentIds:['removed','saved'],deny:true});
 assert.equal(await f.run(),saved);assert.deepEqual(f.calls,[]);assert.equal(f.created.length,0);
});
test('startup discovery reports a safe service-specific reason',()=>{
 const a=host.indexOf('function startupConnectionFailure(error){'),b=host.indexOf('async function testAndSaveStartupConnections(',a);
 const format=new Function(host.slice(a,b)+';return startupConnectionFailure;')();
 const error=Object.assign(new Error('configured verification failed',{cause:Error('Confluence DOCS: space is readable, but Create Page permission was denied')}),{startupDiscoveryService:'Confluence'});
 assert.match(format(error),/Confluence project discovery:.*Create Page permission/);
 assert.match(format(Object.assign(new Error('verification failed',{cause:Error('HTTP 403')}),{startupDiscoveryService:'Jira'})),/Jira project discovery:.*HTTP 403/);
 assert.match(format(Error('The selected space already belongs to a different saved Jira mapping.')), /different saved Jira project/);
});
