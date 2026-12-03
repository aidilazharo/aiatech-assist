'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const view=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../media/start.css'),'utf8');
const extract=(a,b)=>view.slice(view.indexOf(a),view.indexOf(b,view.indexOf(a)));
const ctx=vm.createContext({});
vm.runInContext(extract('function uxTicketState(','// Render actual unfinished Jira prerequisites')+extract('function roleTaskScope(','// BR reservation')+extract('function developerBrUxReady(','// Keep the native select'),ctx);
const root={brRoot:true,brId:'BR-026',roleScopes:{'ux-designer':{count:2,keys:['TC-1','TC-2'],mine:false,available:false}}};
const task=key=>({key,brId:'BR-026',taskRole:'ux-designer',roleMappingVerified:true,publishedSnapshotReady:true,statusCategory:'done',status:'Done'});
test('UI/UX ready requires the entire verified design scope, irrespective of assignment',()=>{
 const rows=[task('TC-1'),task('TC-2')];assert.equal(ctx.developerBrUxReady(root,rows,false),true);
 assert.equal(ctx.developerBrUxReady(root,rows,true),false);
 assert.equal(ctx.developerBrUxReady(root,rows.slice(0,1),false),false);
 for(const change of [{statusCategory:'new',status:'Open'},{status:'Cancelled'},{roleMappingVerified:false},{publishedSnapshotReady:false},{brId:'BR-027'},{taskRole:'software-developer'}])assert.equal(ctx.developerBrUxReady(root,[rows[0],{...rows[1],...change}],false),false);
 assert.equal(ctx.developerBrUxReady({brRoot:true,brId:'BR-026'},rows,false),false);
});
test('rich options and selected value use a separate green status span',()=>{
 assert.match(view,/ready\.className='developer-br-ux-ready';ready\.textContent='UI\/UX Ready'/);
 assert.match(view,/item\.append\(\.\.\.createLabel\(option\)\)/);
 assert.match(view,/trigger\.replaceChildren\(\.\.\.createLabel\(current\)\)/);
 assert.match(css,/\.developer-br-ux-ready\{color:var\(--vscode-testing-iconPassed,#43b96b\)/);
});
