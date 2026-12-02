'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const h=require('../media/completed-br-history');
const ref=(id,key)=>({kind:'local',id,scopeId:id,rootKey:key,title:id});
const record=(id,sourceName,sources,cycleId='cycle')=>({id,title:id,snapshots:[{br:{id,sourceName,approvedRevision:1},cycle:{id:cycleId,sources}}]});
test('groups by exact original source identity, preserves per-BR owners and never uses Jira creator as uploader',()=>{
 const a={name:'GATE.pdf',digest:'a',uploadedBy:'Uploader A'},b={name:'GATE.pdf',digest:'b',uploadedBy:'Uploader B'};
 const groups=[record('BR-001','GATE.pdf',[a]),record('BR-002','GATE.pdf',[a],'other'),record('BR-003','GATE.pdf',[b]),record('BR-004','Unknown.pdf',[])];
 const refs=[ref('BR-001','TC-1'),ref('BR-002','TC-2'),ref('BR-003','TC-3'),ref('BR-004','TC-4'),{kind:'jira',scopeId:'jira:TC-5',rootKey:'TC-5',title:'Jira only'}];
 const issues=[{key:'TC-1',reporter:'Owner A',creator:'Wrong uploader'},{key:'TC-2',reporter:'Owner B'},{key:'TC-5',reporter:'Owner C',creator:'Wrong uploader'}];
 const docs=h.byDocument(groups,refs,issues,[{documentId:'ba-br-BR-003',ownerName:'Verified owner'}]);
 assert.equal(docs.length,4);
 const first=docs.find(d=>d.uploaders.includes('Uploader A'));assert.equal(first.entries.length,2);assert.deepEqual(first.owners,['Owner A','Owner B']);
 const second=docs.find(d=>d.uploaders.includes('Uploader B'));assert.deepEqual(second.owners,['Verified owner']);
 assert.equal(docs.find(d=>d.key==='unknown').uploaderUnknown,true);
 assert.ok(!JSON.stringify(docs).includes('Wrong uploader'));
});
test('ambiguous identical filenames do not invent uploader identity',()=>{
 const group=record('BR-001','GATE.pdf',[{name:'GATE.pdf',digest:'a',uploadedBy:'A'},{name:'GATE.pdf',digest:'b',uploadedBy:'B'}]);
 const [row]=h.byDocument([group],[ref('BR-001','TC-1')],[]);
 assert.equal(row.uploaderUnknown,true);assert.deepEqual(row.uploaders,[]);
});
test('separate document panels appear above Jira items, start collapsed and retain individual BR links',()=>{
 const root=path.join(__dirname,'..'),html=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8'),ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
 assert.ok(html.indexOf('id="baDocumentGroupsSection"')<html.indexOf('id="baJiraInventorySection"'));
 assert.doesNotMatch(html,/>Select BR<\/button>/);
 assert.match(html,/<h2 id="baDocumentGroupsTitle">Business Requirements<\/h2>/);
 const inventory=ui.slice(ui.indexOf('function renderBAJiraInventory()'),ui.indexOf('// Project Manager My Work'));
 assert.match(inventory,/const liveItems=inScope\?jiraInventoryItems:\[\];/);
 assert.match(inventory,/renderBADocumentGroups\(groups,combined\.refs,liveItems\)/);
 const renderer=ui.slice(ui.indexOf('function renderBADocumentGroups('),ui.indexOf('function renderBAJiraInventory()'));
 const iconFrom=ui.indexOf('function sourceActionIcon('),iconTo=ui.indexOf('function renderSourceDocuments(',iconFrom);assert.ok(iconFrom>=0&&iconTo>iconFrom);
 const makeNode=tag=>({tag,children:[],dataset:{},append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]},setAttribute(){},addEventListener(type,fn){this[type]=fn}});
 const rootNode=makeNode('div'),opened=[],scopes=[];let transfers=0;
 const refs=[{scopeId:'jira:TC-1',rootKey:'TC-1'},{scopeId:'jira:TC-2',rootKey:'TC-2'},{scopeId:'jira:TC-3',rootKey:'TC-3'}];
 const docs=[{key:'digest:'+JSON.stringify(['a'.repeat(64)]),title:'GATE_Project.pdf',uploaders:['Uploader A'],owners:['Owner A'],entries:[{owner:'Owner A',title:'One',ref:refs[0]},{owner:'Owner A',title:'Two',ref:refs[1]}]},
 {key:'digest:'+JSON.stringify(['b'.repeat(64)]),title:'TCT.pdf',uploaders:['Uploader A'],owners:['Owner A'],entries:[{owner:'Owner A',title:'Three',ref:refs[2]}]}];
 const dialogBody=makeNode('body');
 const createElement=tag=>Object.assign(makeNode(tag),tag==='dialog'?{addEventListener(type,fn){this[type+'Handler']=fn},showModal(){this.open=true},close(){this.open=false;this.closeHandler?.()},remove(){}}:{});
 const render=new Function('$','activeId','baOwnerState','ATGVCompletedBRHistory','document','brElement','openBARequirementModal','baIconAction','brDeletionBusy',
  [ui.slice(iconFrom,iconTo),renderer,'return renderBADocumentGroups;'].join('\n'))(
  id=>id==='baTransferOpen'?{click(){transfers++}}:rootNode,'project',null,{byDocument:()=>docs},{createElement,createElementNS:(_namespace,tag)=>makeNode(tag),body:dialogBody},(tag,cls,text)=>Object.assign(makeNode(tag),{className:cls,text}),(ref,_answers,scope)=>{opened.push(ref);if(scope)scopes.push(scope);},(node,icon,tooltip)=>Object.assign(node,{text:icon,title:tooltip}),false);
 render([],[],[]);
 assert.equal(rootNode.children.length,2);
 const [first,second]=rootNode.children;
 assert.equal(first.children[0].children[0].children[0].text,'GATE Project - 2 BR - ');
 assert.equal(second.children[0].children[0].children[0].text,'TCT - 1 BR - ');
 assert.equal(first.children[0].children[0].children[1].text,'Owner A');
 assert.equal(first.children[0].children[0].children.length,2);
 assert.equal(first.children[0].children[0].title,'GATE_Project.pdf');
 assert.equal(first.open,false);assert.equal(second.open,false);
 assert.equal(first.children[1].children.length,2);
 first.children[1].children[0].children[0].click();assert.deepEqual(opened,[refs[0]]);
 const event={preventDefault(){},stopPropagation(){}};
 const button=second.children[0].children[1];assert.equal(button.text,'⇄');assert.match(button.dataset.tooltip,/Transfer all 1 BRs/);
 second.open=true;button.click(event);assert.equal(second.open,false);assert.equal(transfers,1);assert.deepEqual(opened,[refs[0],refs[2]]);
 first.open=true;first.children[0].children[1].click(event);assert.equal(first.open,false);assert.equal(transfers,2);
 assert.deepEqual(scopes.map(scope=>scope.keys),[['TC-3'],['TC-1','TC-2']]);assert.equal(dialogBody.children.length,0);
 first.open=true;render([],[],[]);assert.equal(rootNode.children[0].open,false);
});

test('Jira-only BRs group by verified synchronized document digest',()=>{
 const digest='a'.repeat(64);
 const refs=['TC-1','TC-2','TC-3'].map(key=>({kind:'jira',rootKey:key,title:key}));
 const sourceDocument={name:'Original.pdf',digests:[digest],uploaders:['Uploader'],uploaderUnknown:false};
 const issues=[{key:'TC-1',sourceDocument},{key:'TC-2',sourceDocument},{key:'TC-3'}];
 const rows=h.byDocument([],refs,issues);
 assert.equal(rows.length,2);assert.equal(rows[0].title,'Original.pdf');assert.equal(rows[0].entries.length,2);
 assert.deepEqual(rows[0].uploaders,['Uploader']);assert.equal(rows[1].key,'unknown');
});
test('shared source projection requires the exact Jira publication marker',()=>{
 const {sourceMetadata}=require('../src/confluence-br-recovery');
 const digest='b'.repeat(64);
 const register={brs:[{id:'BR-001',source:{name:'Original.pdf'}}],synced:{'BR-001':{key:'TC-1',marker:'verified-marker'}},sourceDocuments:[{name:'Original.pdf',digest,uploadedBy:'Uploader'}]};
 const issues=[{key:'TC-1',type:'Epic',labels:['verified-marker']}];
 assert.deepEqual(sourceMetadata(register,issues),{'TC-1':{name:'Original.pdf',digests:[digest],uploaders:['Uploader'],uploaderUnknown:false}});
 assert.deepEqual(sourceMetadata(register,[{...issues[0],labels:['wrong-marker']}]),{});
 assert.deepEqual(sourceMetadata(register,[{...issues[0],type:'Task'}]),{});
});
