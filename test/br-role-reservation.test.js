'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const host=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
const client=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const html=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8');
const extract=(source,start,end,name)=>vm.runInNewContext(source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)))+'\n'+name);
const check=extract(host,'function assertRoleScopeAssignable(','\nasync function requireWholeDeveloperScope(','assertRoleScopeAssignable');
const wait=extract(client,'function roleBrInternalWait(','\nfunction renderSharedBrProgress','roleBrInternalWait');
const order=require('../src/jira-completion-order');
const epic={key:'APP-1',type:'Epic',summary:'BR-001: Example',statusCategory:'new'};
const a={key:'APP-2',type:'Task',parentKey:epic.key,statusCategory:'new'};
const b={key:'APP-3',type:'Task',parentKey:epic.key,statusCategory:'new',dependsOn:['APP-2']};
const scope={rootKey:epic.key,entries:[a,b]};
test('BR role reservation permits internal sequential waits without marking tasks complete',()=>{
 const rows=order.project([epic,a,b]);
 const reserved=check(scope,rows,order).get(b.key);
 assert.equal(reserved.completionBlocked,false);assert.equal(order.done(reserved),false);
 const legacy={...reserved,completionBlocked:true,completionWaitingDependencies:['APP-2'],completionBlockers:['Prerequisites must be completed: (APP-2)']};
 assert.equal(wait(legacy,rows),true);
});
test('BR role reservation permits external dependencies when inventory and mapping are verified',()=>{
 const external={...b,dependsOn:['APP-9']};
 const rows=[epic,a,external];
 assert.equal(check(scope,order.project(rows),order).get(b.key).completionBlocked,false);
 assert.throws(()=>check(scope,order.project(rows,{complete:false}),order),/unavailable/);
});
test('BR role reservation rejects structural, cancelled and unmapped work',()=>{
 assert.throws(()=>check(scope,order.project([{...epic,brHidden:true},a,b]),order),/unavailable/);
 assert.throws(()=>check(scope,order.project([epic,a,{...b,statusCategory:'done',status:'Cancelled'}]),order),/cancelled/);
 assert.throws(()=>check(scope,order.project([epic,a,{...b,parentKey:'APP-8'}]),order),/no verified BR mapping/);
 assert.equal(wait({...b,completionBlocked:true,completionWaitingDependencies:['APP-9'],completionBlockers:['Prerequisites must be completed: (APP-9)']},[a,b]),false);
});
test('generic role selector uses BR roots and developer delivery task is internal',()=>{
 assert.match(html,/id="roleBrSelect"/);assert.match(html,/id="developerBrJiraSelect" hidden/);
 assert.ok(client.includes("send('roleBrStart',{brId:root.brId,roleId:selectedRole})"));
 assert.ok(client.includes("const selected=keep||linked[0]?.key||'';"));
 assert.ok(host.includes("case 'roleBrStart':"));
});
