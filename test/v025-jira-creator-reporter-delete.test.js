'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const deletion=require('../src/jira-owner-br-deletion');
const source=require('node:fs').readFileSync;
const root=path.join(__dirname,'..');
const config={get:key=>({'jira.baseUrl':'https://example.atlassian.net',
 'jira.email':'signed-in@example.com','jira.projectKey':'TC'}[key]||'')};
const brId='BR-004',epicKey='TC-834',projectId='demo';
function issue(key,parentKey='',type='Story',creator='account-creator',reporter='account-reporter'){
 return {id:key.replace('TC-',''),key,fields:{
  project:{key:'TC'},summary:key===epicKey?'BR-004: Reproducible Verification and Delivery':'Work '+key,
  description:{type:'doc',version:1,content:[]},issuetype:{name:key===epicKey?'Epic':type},
  parent:parentKey?{key:parentKey}:undefined,
  status:{name:'To Do'},updated:'2026-11-21T12:00:00.000+0000',
  creator:{accountId:creator},reporter:{accountId:reporter},labels:[]
 }};
}
function harness({actor='account-creator',creator='account-creator',reporter='account-reporter',
 deleteAllowed=true,mode='valid'}={}){
 const map=new Map([
  [epicKey,issue(epicKey,'','Epic',creator,reporter)],
  ['TC-835',issue('TC-835',epicKey,'Story')],
  ['TC-836',issue('TC-836','TC-835','Task')],
  ['TC-837',issue('TC-837','TC-836','Subtask')]
 ]);
 const deleted=[],requests=[];
 const request=async(url,opts={})=>{
  requests.push([url,opts.method||'GET']);
  if(url.endsWith('/rest/api/3/myself'))return {accountId:actor};
  if(url.includes('/mypermissions'))return {permissions:{
   BROWSE_PROJECTS:{havePermission:true},
   DELETE_ISSUES:{havePermission:deleteAllowed}
  }};
  if(url.endsWith('/rest/api/3/search/jql')){
   const parent=opts.data?.jql?.match(/^parent = (TC-\d+)$/)?.[1];
   if(!parent)throw Error('Untrusted Jira parent search');
   const matches=[...map.values()].filter(x=>x.fields.parent?.key===parent).map(x=>({key:x.key}));
   if(mode==='cross-project'&&parent===epicKey)matches.push({key:'ABC-99'});
   return {issues:matches,isLast:true};
  }
  if(opts.method==='DELETE'){
   const key=url.match(/\/issue\/(TC-\d+)\?deleteSubtasks=false$/)?.[1];
   if(!key)throw Error('Unsafe Jira deletion endpoint');
   if(!map.has(key))throw Error('Already deleted');
   if([...map.values()].some(x=>x.fields.parent?.key===key))throw Error('Parent still has child');
   map.delete(key);deleted.push(key);return {};
  }
  throw Error('Unexpected request '+url);
 };
 const read=async(_config,_token,key)=>{
  const row=map.get(key);
  if(!row)throw Error('HTTP 404');
  return structuredClone(row);
 };
 return {map,request,read,requests,deleted,actor};
}
function register(){return {revision:'revision-1',brs:[],synced:{},roleTaskMappings:{},pending:{},deletedRequirements:[]};}
async function plan(h,reg=register()){
 return deletion.preflight({register:reg,brId,epicKey,projectId,config,token:'token',request:h.request,read:h.read});
}
test('Jira Creator account ID matches and the entire Epic hierarchy is previewed deepest-first',async()=>{
 const h=harness(),p=await plan(h);
 assert.equal(p.actorId,'account-creator');assert.equal(p.eligibility.match,'Creator');
 assert.deepEqual(p.rows.map(row=>row.key),['TC-837','TC-836','TC-835','TC-834']);
 const v=deletion.preview(p);
 assert.match(v.detail,/TC-837/);assert.match(v.detail,/TC-834/);
 assert.match(v.summary,/PERMANENT AND IRREVERSIBLE/);
 assert.equal(h.deleted.length,0,'Preflight must never delete Jira issues');
});
test('Reporter match is independently eligible even when Creator differs',async()=>{
 const h=harness({actor:'account-reporter'}),p=await plan(h);
 assert.equal(p.eligibility.match,'Reporter');assert.equal(h.deleted.length,0);
});
test('nonmatching Creator and Reporter cannot request deletion',async()=>{
 const h=harness({actor:'unrelated-account'});
 await assert.rejects(plan(h),/matching BR Epic Creator or Reporter/);
 assert.equal(h.deleted.length,0);
});
test('Jira Delete Issues permission is mandatory even for the Creator',async()=>{
 const h=harness({deleteAllowed:false});
 await assert.rejects(plan(h),/Browse Projects and Delete Issues/);
 assert.equal(h.deleted.length,0);
});
test('conflicting local BRs and mapped Jira items are protected',async()=>{
 const h=harness();
 await assert.rejects(plan(h,{...register(),brs:[{id:brId}]}),/exists locally/);
 await assert.rejects(plan(h,{...register(),synced:{other:{key:'TC-836'}}}),/another local BR mapping/);
 const own=await plan(h,{...register(),synced:{'BR-004':{key:'TC-834'},'BR-004/story':{key:'TC-835'}}});
 assert.equal(own.rows.length,4,'a missing local BR may retain its original Jira mappings');
 await assert.rejects(plan(h,{...register(),synced:{'BR-004/unrelated':{key:'TC-999'}}}),/outside the selected Epic hierarchy/);
 assert.equal(h.deleted.length,0);
});
test('cross-project or unexpected Jira child blocks deletion before any remote writes',async()=>{
 const h=harness({mode:'cross-project'});
 await assert.rejects(plan(h),/cross-project child/);
 assert.equal(h.deleted.length,0);
});
test('changed or wrong BR Epic title is never treated as owned',async()=>{
 const h=harness();h.map.get(epicKey).fields.summary='BR-999: Another requirement';
 await assert.rejects(plan(h),/does not contain the selected BR identifier/);
});
test('journaled deletion runs deepest-first with no implicit Jira subtasks or Confluence deletion',async t=>{
 const h=harness(),p=await plan(h);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-owned-epic-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const registry={fileFor:()=>path.join(dir,'documents','requirements','br-register.json')};
 const job=deletion.createJob(p);
 await deletion.saveJobs(registry,projectId,{schema:1,jobs:[job]});
 const completed=[];
 const result=await deletion.execute({registry,projectId,job,config,token:'token',request:h.request,read:h.read,
  loadRegister:async()=>register(),finalize:async plan=>{completed.push(plan.brId);}});
 assert.equal(result.status,'completed');
 assert.deepEqual(h.deleted,['TC-837','TC-836','TC-835','TC-834']);
 assert.deepEqual(completed,['BR-004']);
 assert.ok(h.requests.filter(x=>x[1]==='DELETE').every(x=>x[0].includes('?deleteSubtasks=false')));
 assert.ok(h.requests.every(x=>!x[0].includes('/wiki/')));
});
test('changed issue content after approval stops all deletion',async t=>{
 const h=harness(),p=await plan(h);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-owned-epic-drift-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const registry={fileFor:()=>path.join(dir,'documents','requirements','br-register.json')};
 const job=deletion.createJob(p);
 await deletion.saveJobs(registry,projectId,{schema:1,jobs:[job]});
 h.map.get('TC-837').fields.summary='Changed since approval';
 await assert.rejects(deletion.execute({registry,projectId,job,config,token:'token',request:h.request,
  read:h.read,loadRegister:async()=>register(),finalize:async()=>{}}),/hierarchy changed after deletion preview|content changed after preview/);
 assert.equal(h.deleted.length,0);
});
test('new child Story discovered after preview stops deletion before any remote DELETE',async t=>{
 const h=harness(),p=await plan(h);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-owned-epic-newchild-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const registry={fileFor:()=>path.join(dir,'documents','requirements','br-register.json')};
 const job=deletion.createJob(p);
 await deletion.saveJobs(registry,projectId,{schema:1,jobs:[job]});
 h.map.set('TC-838',issue('TC-838',epicKey,'Story'));
 await assert.rejects(deletion.execute({
  registry,projectId,job,config,token:'token',request:h.request,read:h.read,
  loadRegister:async()=>register(),finalize:async()=>{}
 }),/hierarchy changed after deletion preview/);
 assert.equal(h.deleted.length,0);
});
test('user interface offers deletion review and runtime requires typed confirmation plus Creator/Reporter checks',()=>{
 const ui=source(path.join(root,'media/start.js'),'utf8');
 const host=source(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 const section=ui.slice(ui.indexOf('function renderBAJiraBackedEpics(){'),ui.indexOf('function renderBACompletedRecords(){'));
 assert.match(section,/ba-jira-only-delete','🗑'/);assert.match(section,/send\('deleteJiraOnlyBROwned'/);
 assert.match(host,/case 'deleteJiraOnlyBROwned':/);
 assert.match(host,/const phrase='DELETE';/);
 assert.match(host,/creator-reporter-jira-only-deleted/);
});

 test('missing selected Epic returns local-only cleanup without DELETE',async()=>{const h=harness();h.map.delete(epicKey);const p=await plan(h);assert.equal(p.localOnly404,true);assert.equal(p.rows[0].key,epicKey);assert.equal(h.deleted.length,0);});
 test('missing child after preview is skipped and journaled',async t=>{const h=harness(),p=await plan(h);const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-owned-epic-404-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const registry={fileFor:()=>path.join(dir,'project.json')};const job=deletion.createJob(p);await deletion.saveJobs(registry,projectId,{schema:1,jobs:[job]});h.map.delete('TC-837');let unavailable;const result=await deletion.execute({registry,projectId,job,config,token:'token',request:h.request,read:h.read,loadRegister:async()=>register(),finalize:async plan=>{unavailable=plan.unavailableKeys;}});assert.equal(result.status,'completed');assert.deepEqual(unavailable,['TC-837']);assert.deepEqual(h.deleted,['TC-836','TC-835','TC-834']);});


test('stale Jira-only selection routes an exactly mapped local BR to Delete Everywhere',()=>{
 const host=source(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 const start=host.indexOf("if(msg.command==='deleteJiraOnlyBROwned'&&!verifiedIndependentDeletion){");
 const end=host.indexOf('remoteBRDeletionBusy=true;',start);
 assert.ok(start>=0&&end>start);
 const routing=host.slice(start,end);
 assert.match(routing,/msg\.command==='deleteJiraOnlyBROwned'&&!verifiedIndependentDeletion/);
 assert.match(routing,/msg\.projectId!==projectId/);
 assert.match(routing,/brWorkflow\.load\(registry,projectId\)/);
 assert.match(routing,/current\.brs\|\|\[\]/);
 assert.match(routing,/current\.synced\?\.\[brId\]\?\.key/);
 assert.match(routing,/if\(rootKey!==epicKey\)throw Error/);
 assert.match(routing,/await deleteBREverywhere\(\{command:'deleteBREverywhere',projectId,target:'br',brId,revision:current\.revision\}\)/);
 assert.ok(routing.indexOf('if(rootKey!==epicKey)')<routing.indexOf('await deleteBREverywhere('));
});

test('document group deletion routes local BRs and only proceeds to Jira-only after successful local confirmation',async()=>{
 const host=source(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 const start=host.indexOf("if(msg.command==='deleteJiraOnlyBRGroup'&&!verifiedIndependentDeletion){");
 const end=host.indexOf('// Jira inventory may be stale',start);
 assert.ok(start>=0&&end>start);
 // Execute the actual host routing branch with isolated mocked dependencies.
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 const route=new AsyncFunction('msg','verifiedIndependentDeletion','projectId','activeProject','remoteBRDeletionBusy','requireOpened','brWorkflow','registry','jiraOwnerBRDeletion','notice','deleteBREverywhere',
   'switch(msg.command){case "deleteJiraOnlyBRGroup":{'+host.slice(start,end)+'return msg.entries;}}return null;');
 const local={brId:'BR-001',jiraKey:'TC-101'},orphan={brId:'BR-002',jiraKey:'TC-102'};
 const current={revision:7,brs:[{id:local.brId}],synced:{[local.brId]:{key:local.jiraKey}}};
 async function run(entries,{completed=true,jobs=[],revision=7,internal=null}={}){
  const calls=[];
  const result=await route({command:'deleteJiraOnlyBRGroup',projectId:'demo',revision,entries},internal,'demo',{id:'demo'},false,()=>{},
    {load:async()=>current},{},{readJobs:async()=>({jobs})},async()=>{},async payload=>{calls.push(payload);return completed;});
  return {result,calls};
 }
 const localOnly=await run([local]);
 assert.equal(localOnly.result,null);
 assert.deepEqual(localOnly.calls,[{command:'deleteBREverywhere',projectId:'demo',target:'br-group',brIds:['BR-001'],revision:7}]);
 const mixed=await run([local,orphan]);
 assert.deepEqual(mixed.result,[orphan]);
 assert.equal(mixed.calls.length,1);
 assert.equal((await run([local,orphan],{completed:false})).result,null);
 assert.deepEqual(await run([orphan]),{result:[orphan],calls:[]});
 await assert.rejects(run([{...local,jiraKey:'TC-999'}]),/does not match the local publication mapping/);
 await assert.rejects(run([local,local]),/Invalid BR group deletion selection/);
 await assert.rejects(run([local,orphan],{jobs:[{status:'partial',plan:{epicKey:orphan.jiraKey}}]}),/Resume unfinished Jira-only deletion jobs/);
 assert.deepEqual(await run([local],{internal:{}}),{result:[local],calls:[]});
});

test('verified independent publication can delete an exact local mirror without weakening ordinary Jira-only protection',async t=>{
 const h=harness(),reg={...register(),brs:[{id:brId}],synced:{[brId]:{key:epicKey},[brId+'/story']:{key:'TC-835'}}};
 const verifiedScope={actor:h.actor,epicKey,keys:new Set(h.map.keys())};
 const opts={register:reg,brId,epicKey,projectId,config,token:'token',request:h.request,read:h.read};
 await assert.rejects(deletion.preflight(opts),/exists locally/);
 await assert.rejects(deletion.preflight({...opts,verifiedScope:{...verifiedScope,actor:'other'}}),/identity changed/);
 const conflictingRegister={...reg,synced:{...reg.synced,[brId]:{key:'TC-999'}}};
 await assert.rejects(deletion.preflight({...opts,register:conflictingRegister,verifiedScope}),/does not match.*overlapping/);
 await assert.rejects(deletion.preflight({...opts,verifiedScope:{...verifiedScope,keys:new Set([epicKey])}}),/does not match/);
 const p=await deletion.preflight({...opts,verifiedScope});
 assert.equal(p.independentLocal,true);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-independent-local-delete-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const registry={fileFor:()=>path.join(dir,'project.json')},job=deletion.createJob(p);
 await deletion.saveJobs(registry,projectId,{schema:1,jobs:[job]});
 const execute={registry,projectId,job,config,token:'token',request:h.request,read:h.read,loadRegister:async()=>reg,finalize:async()=>{}};
 await assert.rejects(deletion.execute(execute),/Fresh verified independent publication scope/);
 assert.equal(h.deleted.length,0);
 const result=await deletion.execute({...execute,verifiedScope});
 assert.equal(result.status,'completed');
 assert.deepEqual(h.deleted,['TC-837','TC-836','TC-835','TC-834']);
});
test('verified local mirror with all journal issues unavailable can be reconciled without remote DELETE',async()=>{
 const h=harness(),keys=new Set(h.map.keys());h.map.clear();
 const reg={...register(),brs:[{id:brId}],synced:{[brId]:{key:epicKey},[brId+'/story']:{key:'TC-835'}}};
 const p=await deletion.preflight({register:reg,brId,epicKey,projectId,config,token:'token',request:h.request,read:h.read,verifiedScope:{actor:h.actor,epicKey,keys}});
 assert.equal(p.independentLocal,true);assert.equal(p.rows.length,4);assert.ok(p.rows.every(row=>row.absent404));assert.equal(h.deleted.length,0);
});

test('independent deletion reconciles later same-BR child tasks but rejects foreign BRs',async()=>{
 const h=harness(),journalKeys=new Set(h.map.keys());
 h.map.set('TC-838',issue('TC-838','TC-835','Task'));
 const reg={...register(),brs:[{id:brId}],synced:{[brId]:{key:epicKey}},roleTaskMappings:{[brId+'/story/ROLE-dev']:{key:'TC-838'}}};
 const options={register:reg,brId,epicKey,projectKey:'TC',config,token:'token',journalKeys,request:h.request,read:h.read};
 const keys=await deletion.reconcileIndependentScope(options);
 assert.ok(keys.has('TC-838'));
 const p=await deletion.preflight({register:reg,brId,epicKey,projectId,config,token:'token',request:h.request,read:h.read,verifiedScope:{actor:h.actor,epicKey,keys}});
 assert.ok(p.rows.some(row=>row.key==='TC-838'));
 await assert.rejects(deletion.reconcileIndependentScope({...options,otherJournalKeys:new Set(['TC-838'])}),/another published BR/);
 await assert.rejects(deletion.reconcileIndependentScope({...options,register:{...reg,synced:{...reg.synced,'BR-999/story':{key:'TC-838'}}}}),/linked to another BR/);
 h.map.get('TC-838').fields.summary='BR-999: unrelated';
 await assert.rejects(deletion.reconcileIndependentScope(options),/references another Business Requirement/);
 assert.equal(h.deleted.length,0);
});
test('verified history or exact child mapping can establish a missing local Epic mapping',async()=>{
 const h=harness(),keys=new Set(h.map.keys()),scope={actor:h.actor,epicKey,keys};
 const reg={...register(),brs:[{id:brId}],completedIndex:[{id:brId,jiraKey:epicKey}]};
 const opts={register:reg,brId,epicKey,projectId,config,token:'token',request:h.request,read:h.read,verifiedScope:scope};
 assert.equal((await deletion.preflight(opts)).independentLocal,true);
 assert.equal((await deletion.preflight({...opts,register:{...reg,completedIndex:[],synced:{[brId+'/story']:{key:'TC-835'}}}})).independentLocal,true);
 await assert.rejects(deletion.preflight({...opts,register:{...reg,completedIndex:[]}}),/missing with no verified child mapping/);
 const distinct=await deletion.preflight({...opts,register:{...reg,synced:{[brId]:{key:'TC-999'}}}});
 assert.equal(distinct.independentDistinct,true);assert.ok(!distinct.independentLocal);
});

test('same BR number with disjoint local Epic deletes only the independently verified Jira publication',async t=>{
 const h=harness(),keys=new Set(h.map.keys()),scope={actor:h.actor,epicKey,keys};
 h.map.set('TC-893',issue('TC-893','','Epic'));
 h.map.set('TC-894',issue('TC-894','TC-893','Story'));
 const reg={...register(),brs:[{id:brId}],synced:{[brId]:{key:'TC-893'},[brId+'/story']:{key:'TC-894'}}};
 const opts={register:reg,brId,epicKey,projectId,config,token:'token',request:h.request,read:h.read,verifiedScope:scope};
 const p=await deletion.preflight(opts);
 assert.equal(p.independentDistinct,true);assert.ok(!p.independentLocal);
 assert.match(deletion.preview(p).detail,/entire local BR register is preserved/);
 assert.ok(!p.rows.some(row=>row.key==='TC-893'||row.key==='TC-894'));
 await assert.rejects(deletion.preflight({...opts,register:{...reg,synced:{...reg.synced,[brId+'/overlap']:{key:'TC-835'}}}}),/overlapping/);
 await assert.rejects(deletion.preflight({...opts,register:{...reg,pending:{[brId+'/pending']:{}}}}),/unresolved/);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-distinct-epic-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const registry={fileFor:()=>path.join(dir,'project.json')},job=deletion.createJob(p);
 await deletion.saveJobs(registry,projectId,{schema:1,jobs:[job]});
 const original=JSON.stringify(reg);
 const execute={registry,projectId,job,config,token:'token',request:h.request,read:h.read,loadRegister:async()=>reg,finalize:async saved=>assert.equal(saved.independentDistinct,true)};
 await assert.rejects(deletion.execute(execute),/Fresh verified independent publication scope/);
 const result=await deletion.execute({...execute,verifiedScope:scope});
 assert.equal(result.status,'completed');
 assert.deepEqual(h.deleted,['TC-837','TC-836','TC-835','TC-834']);
 assert.ok(h.map.has('TC-893')&&h.map.has('TC-894'));
 assert.equal(JSON.stringify(reg),original);
});
test('host finalization does not tombstone a disjoint local Epic with the same BR number',()=>{
 const host=source(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
 const start=host.indexOf('if(savedPlan.independentDistinct){'),end=host.indexOf('if(savedPlan.independentLocal){',start);
 assert.ok(start>=0&&end>start);
 assert.match(host.slice(start,end),/expectedRevision=current.revision;\s*return;/);
 assert.doesNotMatch(host.slice(start,end),/brWorkflow\.write|forceDeleteBusinessRequirements|deletedRequirements\.push/);
});
