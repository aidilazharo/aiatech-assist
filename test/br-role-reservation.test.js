'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const host=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
const client=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const html=fs.readFileSync(path.join(root,'src/lib/webview/dashboard-html.js'),'utf8');
const extract=(source,start,end,name)=>vm.runInNewContext(source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)))+'\n'+name);
const check=extract(host,'function assertRoleScopeAssignable(','\nasync function requireWholeDeveloperScope(','assertRoleScopeAssignable');
const wait=extract(client,'function roleBrInternalWait(','\nfunction renderSharedBrProgress','roleBrInternalWait');
const a={key:'APP-2',completionBrRoot:'APP-1',completionBlocked:false,statusCategory:'new'};
const b={key:'APP-3',completionBrRoot:'APP-1',completionBlocked:true,statusCategory:'new',completionWaitingDependencies:['APP-2'],completionBlockers:['Prerequisites must be completed: (APP-2)']};
const scope={rootKey:'APP-1',entries:[a,b]},order={done:r=>r.statusCategory==='done'&&r.status!=='Cancelled'};
test('BR role reservation permits internal sequential waits without marking tasks complete',()=>{
 assert.equal(check(scope,[a,b],order).size,2);assert.equal(wait(b,[a,b]),true);
 assert.equal(b.completionBlocked,true);assert.equal(order.done(b),false);
});
test('BR role reservation permits external waiting tasks when another task is ready',()=>{
 const external={...b,completionWaitingDependencies:['APP-9']};assert.equal(check(scope,[a,external],order).size,2);
 assert.throws(()=>check(scope,[{...a,completionBlocked:true,completionWaitingDependencies:['APP-8'],completionBlockers:['Prerequisites must be completed: (APP-8)']},external],order),/No ready/);
});
test('BR role reservation rejects structural, cancelled and unmapped work',()=>{
 for(const row of [{...b,completionBlockers:[...b.completionBlockers,'Circular dependency']},{...b,statusCategory:'done',status:'Cancelled'},{...b,completionBrRoot:'APP-8'}]){
  assert.throws(()=>check(scope,[a,row],order));
 }
 assert.equal(wait({...b,completionWaitingDependencies:['APP-9']},[a,b]),false);
});
test('generic role selector uses BR roots and developer delivery task is internal',()=>{
 assert.match(html,/id="roleBrSelect"/);assert.match(html,/id="developerBrJiraSelect" hidden/);
 assert.ok(client.includes("send('roleBrStart',{brId:root.brId,roleId:selectedRole})"));
 assert.ok(client.includes("const selected=keep||linked[0]?.key||'';"));
 assert.ok(host.includes("case 'roleBrStart':"));
});
