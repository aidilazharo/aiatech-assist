'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const shared=require('../src/developer-approved-ui');
const contracts=require('../src/ux-screen-contract');
const tdd=require('../src/developer-tdd');
const screen={name:'Person names',components:['Add form: associated Person name label, text input, 1–80 characters after trimming, and Add button.','Empty message “No names yet”.','Edit and Delete buttons.','Save and Cancel buttons.'],interactions:[]};
const handoff=[{kind:'ux-ticket',sourceTicketKey:'TC-712',sourceStoryKey:'TC-712',number:2,designFramework:'repository',screens:[screen],derivedVisualContract:contracts.derive(screen,{style:{colors:{accent:'#d31145'}}})}];
const entry={path:'src/main.tsx',content:"import App from './App'; import {createRoot} from 'react-dom/client'; createRoot(document.getElementById('root')).render(<App/>);"};
const app={path:'src/App.tsx',content:"import {ApprovedCrudScreen as PersonScreen} from './atgv-approved/tc-712-v2/Screens'; export default function App(){return <PersonScreen provider={liveProvider}/>;}"};
test('approved shared files are installed at the verified frontend root and protected from AI manifests',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-approved-ui-'));
 try{
  const names=await shared.prepare(root,handoff,['apps/web']);assert.ok(names.length>=4);assert.ok(names.every(x=>x.startsWith('apps/web/src/atgv-approved/tc-712-v2/')));
  assert.deepEqual(await shared.prepare(root,handoff,['apps/web']),names);
  const web=path.join(root,'apps/web');const reviewed=await shared.inspect(web,handoff,[entry,app]);
  assert.deepEqual(reviewed.issues,[]);assert.deepEqual(reviewed.screens,['Person names']);
  assert.match((await shared.inspect(web,handoff,[entry,{...app,path:'src/Unused.tsx'}])).issues.join(' '),/must be imported/);
  const core=names.find(x=>x.endsWith('SharedCrud.js'));
  await fs.appendFile(path.join(root,core),'\n// changed');
  assert.match((await shared.inspect(web,handoff,[entry,app])).issues.join(' '),/modified approved UI/);
  await assert.rejects(shared.prepare(root,handoff,['apps/web']),/source changed/);
  assert.throws(()=>tdd.guardManifest(JSON.stringify({summary:'redesign',files:[{path:core,content:'changed'}]}),{kind:'code'}),/host-managed/);
  await assert.rejects(shared.prepare(root,handoff,['a','b']),/one verified React frontend/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('unsupported handoffs keep their existing implementation flow',async()=>{
 assert.deepEqual(shared.bundle([{kind:'ux-ticket',screens:[{name:'Dashboard'}]}]),[]);
 assert.equal(shared.guidance([]),'');
 assert.deepEqual(await shared.prepare('/unused',handoff,[]),[]);
});
