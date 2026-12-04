'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../media/atgv-mywork-wave-chat.js'),'utf8');
const start=source.indexOf('(function initStartupCursorWave(){');
const end=source.indexOf('\n})();',start);
assert.ok(start>=0&&end>start);
const script=source.slice(start,end+6);
function fixture(reduced=false){
 const events={},frames=new Map(),draws=[],nodes={};
 let next=0,now=0,visible=true;
 const media={matches:reduced,addEventListener(type,fn){events['motion:'+type]=fn;}};
 const ctx={setTransform(){},clearRect(){draws.push([]);},createLinearGradient(){return {addColorStop(){}};},beginPath(){},moveTo(x,y){draws.at(-1).push([x,y]);},lineTo(x,y){draws.at(-1).push([x,y]);},stroke(){}};
 const canvas={style:{},isConnected:true,width:0,height:0,setAttribute(k,v){this[k]=v;},getContext(){return ctx;},getClientRects(){return visible?[{}]:[];},getBoundingClientRect(){return {left:0,top:0,width:300,height:300};}};
 nodes.gateView={getBoundingClientRect(){return {left:0,top:0,width:600,height:300};},addEventListener(type,fn){events[type]=fn;}};
 const summary={classList:{add(name){this.name=name;}},prepend(node){nodes[node.id]=node;}};
 nodes.startupPrerequisiteDetails={querySelector(tag){assert.equal(tag,'summary');return summary;}};
 nodes.startupComputerCard={};
 const document={hidden:false,getElementById:id=>nodes[id],createElement:()=>canvas,addEventListener(type,fn){events[type]=fn;}};
 const window={devicePixelRatio:2,matchMedia:()=>media,addEventListener(type,fn){events[type]=fn;}};
 vm.runInNewContext(script,{document,window,performance:{now:()=>now},requestAnimationFrame(fn){frames.set(++next,fn);return next;},cancelAnimationFrame(id){frames.delete(id);}});
 return {canvas,summary,events,frames,draws,media,hide(){visible=false;},step(){const queued=[...frames.values()];frames.clear();now+=16;queued.forEach(fn=>fn(now));}};
}
test('startup wave stays circular and slowly orbits while visible at idle',()=>{
 const f=fixture();
 assert.equal(f.canvas.id,'startupCursorWave');
 assert.equal(f.canvas['aria-hidden'],'true');
 assert.equal(f.canvas.style.pointerEvents,'none');
 assert.equal(f.canvas.width,600);
 assert.equal(f.canvas.height,600);
 assert.equal(f.summary.classList.name,'atgv-startup-circular-wave');
 assert.equal(f.canvas.style.position,'absolute');
 const points=f.draws.at(-1);
 assert.ok(Math.hypot(points[0][0]-points[160][0],points[0][1]-points[160][1])<.001,'first strand forms a closed ring');
 assert.ok(points.every(([x,y])=>x>=0&&x<=300&&y>=0&&y<=300),'ring stays inside the canvas');
 assert.ok(points.every(([x,y])=>Math.hypot(x-150,y-150)>110),'center remains clear for live status');
 const initial=JSON.stringify(f.draws.at(-1));
 assert.equal(f.frames.size,1);
 for(let i=0;i<20;i++)f.step();
 assert.notEqual(JSON.stringify(f.draws.at(-1)),initial);
 assert.equal(f.draws.at(-1).length,805,'idle is only five circular strands');
 assert.equal(f.frames.size,1);
});
test('faster pointer movement reveals AIA crest and idle fades back to orbit',()=>{
 const f=fixture();
 f.events.pointermove({clientX:100,clientY:100,pointerType:'mouse',timeStamp:0});
 f.events.pointermove({clientX:103,clientY:100,pointerType:'mouse',timeStamp:100});
 for(let i=0;i<20;i++)f.step();
 assert.equal(f.draws.at(-1).length,805,'slow movement stays abstract');
 for(let i=0;i<30;i++){
  f.events.pointermove({clientX:i%2?270:40,clientY:150,pointerType:'mouse',timeStamp:120+i*16});f.step();
 }
 assert.ok(f.draws.at(-1).length>805,'fast movement reveals the emblem strokes');
 f.events.pointerleave();
 for(let i=0;i<400;i++)f.step();
 assert.equal(f.draws.at(-1).length,805,'emblem dissolves back to five strands');
 assert.equal(f.frames.size,1,'gentle orbit continues');
});
test('reduced motion, touch, hidden startup and blur respect animation lifecycle',()=>{
 const r=fixture(true);
 r.events.pointermove({clientX:540,clientY:240,pointerType:'mouse',timeStamp:100});
 assert.equal(r.frames.size,0);
 const f=fixture();
 f.events.pointermove({clientX:540,clientY:240,pointerType:'touch',timeStamp:100});
 assert.equal(f.frames.size,1,'only idle orbit is scheduled');
 f.events.pointermove({clientX:540,clientY:240,pointerType:'mouse',timeStamp:100});
 f.events.blur();
 assert.equal(f.frames.size,0);
 f.events.focus();
 assert.equal(f.frames.size,1);
 f.events.pointermove({clientX:540,clientY:240,pointerType:'mouse',timeStamp:100});
 f.hide();f.step();
 assert.equal(f.frames.size,0);
});
