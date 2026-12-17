'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const host=fs.readFileSync(path.join(__dirname,'../src/lib/runtime/extension-runtime.js'),'utf8');
const ui=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../src/lib/webview/dashboard-html.js'),'utf8');
const access=new Function(host.slice(host.indexOf('function baCycleAccess('),host.indexOf('async function requireBAWritableCycle('))+';return baCycleAccess;')();
const snapshot=(me,documents=[])=>({me,scope:'jira-confluence',documents});
test('foreign owner cannot prepare an existing source or generated BR',()=>{
 const r={cycleOwnerId:'a',sourceDocuments:[{}],brs:[]};
 assert.equal(access(r,snapshot('b')).writable,false);
 assert.equal(access(r,snapshot('a')).writable,true);
 assert.equal(access(r,{...snapshot('a'),cached:true}).writable,false);
 assert.equal(access({...r,brs:[{id:'BR-1'}]},snapshot('a',[{documentId:'ba-br-BR-1',ownerId:'b'}])).writable,false);
});
test('archived foreign approvals do not prevent a new owned cycle',()=>{
 const r={cycleOwnerId:'b',brs:[{id:'BR-1',archivedFromRestart:true,status:'approved'}]};
 assert.equal(access(r,snapshot('b',[{documentId:'ba-br-BR-1',ownerId:'a'}])).writable,true);
 assert.equal(access({sourceDocuments:[]},snapshot('b')).writable,true);
});
test('legacy source without verified ownership fails closed',()=>{
 assert.equal(access({sourceDocuments:[{}]},snapshot('b')).writable,false);
 assert.equal(access({sourceDocuments:[{}],restartHistory:[{actor:'b'}]},snapshot('b')).writable,true);
});
test('opening foreign BR checks ownership before automatic preparation and new action is distinct',()=>{
 const section=host.slice(host.indexOf("case 'baPreparationState':"),host.indexOf("case 'baAutoResolveAttention':"));
 assert.ok(section.indexOf('baCycleAccess')<section.indexOf('await runBRPreparation()'));
 assert.match(section,/readOnly:true/);
 assert.match(host,/restartIncomplete\|\|!baPublicationComplete\(current\)/);
 assert.match(ui,/send\('createBusinessRequirements'/);
 assert.match(html,/> New Business Requirements<\/button>/);
});

test('BA view, recommendation and new-cycle host route refresh shared BR state before using local progress',()=>{
 const opening=host.slice(host.indexOf("case 'baPreparationState':"),host.indexOf("case 'baAutoResolveAttention':"));
 const create=host.slice(host.indexOf("case 'createBusinessRequirements':"),host.indexOf("case 'restartDiscoverySources':"));
 assert.match(opening,/await refreshBARegister\(projectId,ownership\)/);
 assert.match(host,/localBR=\(await refreshBARegister\(projectId,ownership\)\)\.register/);
 assert.match(host,/syncConfluenceSourceVault\(projectId,'ba-read',\{mode:'pull',ownership\}\)/);
 assert.ok(create.indexOf('await refreshBARegister')<create.indexOf('await brWorkflow.startOrRestart'));
 assert.match(create,/Shared publication could not be verified/);
});

test('document owner is visible to owner and observer, transfer supersedes original uploader',()=>{
 const r={cycleOwnerId:'a',sourceDocuments:[{sourceId:'DOC-1',digest:'d',uploadedBy:'Original Analyst'}],brs:[{id:'BR-1'}]};
 for(const me of ['a','b']){
  const result=access(r,{...snapshot(me,[{documentId:'ba-cycle-DOC-1',ownerId:'a',ownerName:'Original Analyst'}]),meName:'Current user'});
  assert.equal(result.owner.ownerName,'Original Analyst');assert.equal(result.owner.verified,true);
  assert.equal(result.writable,me==='a');
 }
 assert.equal(access(r,snapshot('b',[{documentId:'ba-cycle-DOC-1',ownerId:'b',ownerName:'New Analyst'}])).owner.ownerName,'New Analyst');
 assert.equal(access(r,{...snapshot('a'),cached:true}).owner.verified,false);
 const unknown=access({sourceDocuments:[{digest:'d',uploadedBy:'Uploader'}]},snapshot('b'));
 assert.equal(unknown.owner.ownerId,'');assert.equal(unknown.owner.uploadedBy,'Uploader');assert.equal(unknown.writable,false);
});
test('BA chat always offers new requirements without bypassing host ownership',()=>{
 const chat=fs.readFileSync(path.join(__dirname,'../media/atgv-mywork-ai.js'),'utf8');
 const automatic=fs.readFileSync(path.join(__dirname,'../media/ba-automatic-ui.js'),'utf8');
 assert.match(chat,/create\.textContent='New Business Requirements'/);
 assert.match(chat,/list\.prepend\(create\)/);
 assert.match(automatic,/Document owner: /);
 assert.match(automatic,/baSharedRegisterRestored/);
 assert.match(host,/updateAttachment|sourceVaultFlight/);
});

test('My Work new BR action can resolve current state when local register is absent',()=>{
 const click=ui.slice(ui.indexOf('function beginNewBusinessRequirement('),ui.indexOf("$('baNewRequirement').addEventListener"));
 assert.doesNotMatch(click,/\|\|!brState\|\|/);
 assert.match(click,/resolveCurrent:fromChat\|\|!brState/);
 assert.match(ui,/beginNewBusinessRequirement\(null,\{fromChat:true\}\)/);
 const create=host.slice(host.indexOf("case 'createBusinessRequirements':"),host.indexOf("case 'restartDiscoverySources':"));
 assert.match(create,/msg\.resolveCurrent===true&&msg\.projectId===projectId/);
 assert.match(create,/baNewRequirementResult/);
 assert.match(create,/latest\.revision!==current\.revision/);
 assert.match(create,/!latestAccess\.writable&&\(restartIncomplete\|\|!baPublicationComplete\(latest\)\)/);
});

test('missing shared owner and empty source are safe during preparation refresh',()=>{
 const register={sourceDocuments:[],brs:[]};
 assert.equal(access(register,snapshot('ba'),undefined).writable,true);
 assert.equal(access(register,null,null).writable,false);
 assert.equal(access(register,snapshot('ba'),{ownerId:'other'}).owner.ownerId,'');
 const shared={ownerId:'other',sourceDigest:'source-digest'};
 const result=access({sourceDocuments:[{digest:'source-digest'}]},snapshot('ba'),shared);
 assert.equal(result.owner.ownerId,'other');
 assert.equal(result.writable,false);
});
