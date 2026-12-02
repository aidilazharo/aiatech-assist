'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const host=fs.readFileSync(path.join(root,'src/lib/runtime/extension-runtime.js'),'utf8');
const ui=fs.readFileSync(path.join(root,'media/start.js'),'utf8');
const css=fs.readFileSync(path.join(root,'media/start.css'),'utf8');
const source=host.slice(host.indexOf("case 'deleteLocalProject':"),host.indexOf("case 'importProjectFolder':"));
test('saved project rows include an accessible icon-only delete action',()=>{
 const row=ui.slice(ui.indexOf('function gateProjectRow('),ui.indexOf('function renderGateResults('));
 assert.match(row,/gate-project-delete/);
 assert.match(row,/BA_ICONS\.trash/);
 assert.match(row,/remove\.setAttribute\('aria-label',remove\.title\)/);
 assert.match(row,/send\('deleteLocalProject',\{projectId:project\.id\}\)/);
 assert.match(row,/actions\.append\(action,remove\)/);
 assert.match(css,/\.gate-project-actions>\.gate-project-delete/);
});
async function exercise({accept=true,active=false,unsafe=false,stale=false,trashFails=false}={}){
 const dir='/workspace/projects/demo',project={id:'demo',name:'Demo',updatedAt:'t1'},events=[],deletes=[],states=[];
 const memento=new Map([['atgvAssist.recentProjects',['demo','other']],['atgvAssist.activeProject','demo']]);
 let reads=0;
 const registry={root:'/workspace/projects',fileFor:()=>dir+'/atgv.project.json',read:async()=>({...project,updatedAt:stale&&++reads>=3?'t2':'t1'})};
 const result=vm.runInNewContext('(async()=>{switch(msg.command){'+source+'}})()',{
  msg:{command:'deleteLocalProject',projectId:'demo'},registry,activeProject:active?project:undefined,
  getWorkspace:()=>({uri:{fsPath:'/workspace'}}),openingLocked:false,openingFlow:{phase:'search',candidate:null},
  startupSequence:0,activeHostProcesses:new Set(),architectInstallAbort:null,developerBrRun:null,
  guardedOpeningStep:fn=>fn(),path,
  fs:{realpath:async p=>unsafe&&p===dir?'/outside/demo':p,lstat:async()=>({isDirectory:()=>true,isSymbolicLink:()=>false})},
  uiWarning:async()=>accept?'Delete Project':'Cancel',
  vscode:{workspace:{isTrusted:true,fs:{delete:async(p,options)=>{if(trashFails)throw Error('Trash unavailable');deletes.push([p,options]);}}},Uri:{file:p=>p}},
  context:{workspaceState:{get:(k,d)=>memento.get(k)??d,update:async(k,v)=>{states.push(k);memento.set(k,v);}}},
  tree:{refresh(){}},dashboard:{webview:{postMessage:async m=>events.push(m)}},report(){},refreshDashboard:async()=>{}
 });
 await result;return {deletes,events,states,memento};
}
test('confirmed local deletion sends only the selected project to Trash',async()=>{
 const r=await exercise();
 assert.equal(r.deletes.length,1);assert.equal(r.deletes[0][0],'/workspace/projects/demo');
 assert.equal(r.deletes[0][1].recursive,true);assert.equal(r.deletes[0][1].useTrash,true);
 assert.deepEqual(Array.from(r.memento.get('atgvAssist.recentProjects')),['other']);
 assert.equal(r.events[0].deleted,true);assert.equal(r.events[0].failed,false);
});
test('cancelled, active, unsafe, stale and failed Trash operations preserve project data',async()=>{
 for(const options of [{accept:false},{active:true},{unsafe:true},{stale:true},{trashFails:true}]){
  const r=await exercise(options);assert.equal(r.deletes.length,0);assert.equal(r.states.length,0);assert.equal(r.events[0].deleted,false);
  assert.equal(r.events[0].failed,options.accept!==false);
 }
});
