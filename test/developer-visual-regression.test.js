'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const visual=require('../src/developer-visual-regression');
const contracts=require('../src/ux-screen-contract');
const screen={name:'Person names',components:['Add form: associated Person name label, text input, 1–80 characters after trimming, and Add button.','Empty message “No names yet”.','Edit and Delete buttons.','Save and Cancel buttons.'],interactions:[]};
const contract=contracts.derive(screen,{});
const handoff=[{kind:'ux-ticket',number:2,sourceTicketKey:'TC-712',screens:[screen],derivedVisualContract:contract}];
function fixture({differentPixels=0,safe=true}={}){
 let closed=0,contexts=0,captures=0;
 const target={waitFor:async()=>{},evaluate:async()=>safe,boundingBox:async()=>({width:340,height:180}),screenshot:async()=>{captures++;return Buffer.from('png');}};
 const page={setDefaultTimeout(){},goto:async()=>{},setContent:async()=>{},addStyleTag:async()=>{},locator:()=>target,waitForFunction:async()=>{},evaluate:async(fn,arg)=>arg?.a?{sameSize:true,width:340,height:180,differentPixels,totalPixels:61200}:null};
 const chromium={launch:async()=>({newContext:async()=>{contexts++;return {route:async()=>{},newPage:async()=>page,close:async()=>{closed++;}};},close:async()=>{closed++;}})};
 return {chromium,counts:()=>({closed,contexts,captures})};
}
test('style differences and bounded repair retain approved source protections',()=>{
 const expected={heading:{rect:[0,0,100,20],style:{color:'red','font-size':'14px'}}};
 const actual={heading:{rect:[0,0,100,20],style:{color:'blue','font-size':'14px'}}};
 assert.deepEqual(visual.compareStyles(expected,actual),[{element:'heading',property:'color',expected:'red',actual:'blue'}]);
 assert.throws(()=>visual.guardStyleRepair([{path:'src/atgv-approved/tc-712-v2/Screens.css'}]),/unprotected/);
 assert.throws(()=>visual.guardStyleRepair([{path:'src/App.tsx'}]),/stylesheets/);
 assert.equal(visual.guardStyleRepair([{path:'src/App.css'}]).length,1);
 const checks=visual.viewportSizes.map(viewport=>({ticket:'TC-712',revision:2,contractSha:contract.sha,viewport,status:'passed'}));
 assert.throws(()=>visual.requirePassed({status:'passed',passed:true,checks:checks.slice(0,2)},handoff),{code:'UI_VISUAL_UNAVAILABLE'});
 assert.equal(visual.requirePassed({status:'passed',passed:true,checks},handoff),true);
});
test('visual regression only accepts loopback runtime URLs',()=>{
 assert.equal(visual.localUrl('http://127.0.0.1:5173').hostname,'127.0.0.1');
 for(const url of ['https://example.com','file:///tmp/app.html','http://user:pass@localhost:5173'])assert.throws(()=>visual.localUrl(url),/verified local/);
 assert.equal(visual.viewportSizes.length,3);
});
test('all three component screenshots must match to report visual verification',async()=>{
 const f=fixture(),result=await visual.verify({worktree:'/unused',url:'http://localhost:5173',handoff,chromium:f.chromium});
 assert.equal(result.passed,true);assert.equal(result.checks.length,3);assert.equal(f.counts().captures,6);assert.equal(f.counts().closed,4);
 const d=fixture({differentPixels:1});
 const mismatch=await visual.verify({worktree:'/unused',url:'http://localhost:5173',handoff,chromium:d.chromium});
 assert.equal(mismatch.status,'mismatch');assert.equal(mismatch.passed,false);
});
test('nonempty data and unavailable browsers are never declared visually verified',async()=>{
 const f=fixture({safe:false}),result=await visual.verify({worktree:'/unused',url:'http://localhost:5173',handoff,chromium:f.chromium});
 assert.equal(result.passed,null);assert.equal(result.status,'unavailable');assert.equal(f.counts().captures,0);
 const missing=await visual.verify({worktree:'/unused',url:'http://localhost:5173',handoff,chromium:{launch:async()=>{throw Error('not installed');}}});
 assert.equal(missing.status,'unavailable');assert.equal(missing.passed,null);
 assert.equal((await visual.verify({handoff:[]})).status,'not-applicable');
});
