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
function fixture(reduced=false,initialProgress=100){
 const events={},frames=new Map(),draws=[],colors=[],strokes=[],nodes={};
 let next=0,now=0,visible=true,progress=initialProgress,notifyProgress=null;
 nodes.startupScanToolTrack={getAttribute:()=>String(progress)};
 const media={matches:reduced,addEventListener(type,fn){events['motion:'+type]=fn;}};
 const ctx={setTransform(){},clearRect(){draws.push([]);colors.push([]);strokes.push([]);},createLinearGradient(){return {addColorStop(_p,v){colors.at(-1).push(v);}};},beginPath(){strokes.at(-1).push([]);},moveTo(x,y){draws.at(-1).push([x,y]);strokes.at(-1).at(-1).push([x,y]);},lineTo(x,y){draws.at(-1).push([x,y]);strokes.at(-1).at(-1).push([x,y]);},stroke(){}};
 const canvas={style:{},isConnected:true,width:0,height:0,setAttribute(k,v){this[k]=v;},getContext(){return ctx;},getClientRects(){return visible?[{}]:[];},getBoundingClientRect(){return {left:0,top:0,width:300,height:300};}};
 nodes.gateView={getBoundingClientRect(){return {left:0,top:0,width:600,height:300};},addEventListener(type,fn){events[type]=fn;}};
 const summary={classList:{add(name){this.name=name;}},prepend(node){nodes[node.id]=node;}};
 nodes.startupPrerequisiteDetails={querySelector(tag){assert.equal(tag,'summary');return summary;}};
 nodes.startupComputerCard={};
 const document={hidden:false,getElementById:id=>nodes[id],createElement:()=>canvas,addEventListener(type,fn){events[type]=fn;}};
 const window={devicePixelRatio:2,matchMedia:()=>media,addEventListener(type,fn){events[type]=fn;}};
 vm.runInNewContext(script,{document,window,performance:{now:()=>now},MutationObserver:class{constructor(fn){notifyProgress=fn;}observe(){}},requestAnimationFrame(fn){frames.set(++next,fn);return next;},cancelAnimationFrame(id){frames.delete(id);}});
 return {canvas,summary,events,frames,draws,colors,strokes,media,setProgress(value){progress=value;notifyProgress?.();},hide(){visible=false;},step(){const queued=[...frames.values()];frames.clear();now+=16;queued.forEach(fn=>fn(now));}};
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
 assert.equal(f.draws.at(-1).length,970,'idle uses two perimeter paths and eight arc paths');
 assert.equal(f.frames.size,1);
});
test('faster pointer movement reveals AIA crest and idle fades back to orbit',()=>{
 const f=fixture();
 f.events.pointermove({clientX:100,clientY:100,pointerType:'mouse',timeStamp:0});
 f.events.pointermove({clientX:103,clientY:100,pointerType:'mouse',timeStamp:100});
 for(let i=0;i<20;i++)f.step();
 assert.equal(f.draws.at(-1).length,970,'slow movement retains the same strands');
 const idle=f.draws.at(-1);
 for(let i=0;i<70;i++){
  f.events.pointermove({clientX:i%2?270:40,clientY:150,pointerType:'mouse',timeStamp:120+i*16});f.step();
 }
 assert.equal(f.draws.at(-1).length,idle.length,'no overlay paths are added');
 assert.ok(f.draws.at(-1).some(([x,y],i)=>Math.hypot(x-idle[i][0],y-idle[i][1])>25),'the same arc points travel into the emblem');
 assert.ok(f.colors.at(-1).some(v=>!v.startsWith('rgba(211,17,69,')),'high speed creates rainbow gradients');
 f.events.pointerleave();
 for(let i=0;i<800;i++)f.step();
 assert.equal(f.draws.at(-1).length,970,'the same strands remain after the return');
 assert.ok(f.draws.at(-1).every(([x,y])=>Math.hypot(x-150,y-150)>110),'emblem returns to the perimeter');
 assert.ok(f.colors.at(-1).every(v=>v.startsWith('rgba(211,17,69,')),'rainbow fades back to red');
 assert.equal(f.frames.size,1,'gentle orbit continues');
});
test('reduced motion, touch, hidden startup stops motion while blur preserves the idle orbit',()=>{
 const r=fixture(true);
 r.events.pointermove({clientX:540,clientY:240,pointerType:'mouse',timeStamp:100});
 assert.equal(r.frames.size,0);
 const f=fixture();
 f.events.pointermove({clientX:540,clientY:240,pointerType:'touch',timeStamp:100});
 assert.equal(f.frames.size,1,'only idle orbit is scheduled');
 f.events.pointermove({clientX:540,clientY:240,pointerType:'mouse',timeStamp:100});
 f.events.blur();
 assert.equal(f.frames.size,1,'visible idle orbit continues even without focus');
 f.events.focus();
 assert.equal(f.frames.size,1);
 f.events.pointermove({clientX:540,clientY:240,pointerType:'mouse',timeStamp:100});
 f.hide();f.step();
 assert.equal(f.frames.size,0);
});

test('fixed-diameter progress grows clockwise by arc length and resets on rerun',()=>{
 const f=fixture(true,0),points=()=>f.draws.at(-1),first=()=>f.strokes.at(-1)[0];
 const near=(a,b)=>assert.ok(Math.abs(a-b)<.001,`expected ${a} near ${b}`);
 assert.equal(points().length,0,'0% draws no completed arc');
 const radius=300*.423;
 for(const [percent,x,y] of [[25,150+radius,150],[50,150,150+radius],[75,150-radius,150],[100,150,150-radius]]){
  f.setProgress(percent);
  const arc=first(),begin=arc[0],finish=arc.at(-1);
  near(begin[0],150);near(begin[1],150-radius);
  near(finish[0],x);near(finish[1],y);
  assert.equal(arc.length,160*percent/100+1);
  for(const [px,py] of arc)near(Math.hypot(px-150,py-150),radius);
  if(percent<100)for(const [px,py] of points()){
   let theta=(Math.atan2(py-150,px-150)+Math.PI/2+Math.PI*2)%(Math.PI*2);
   if(theta>Math.PI*2-.00001)theta=0;
   assert.ok(theta<=Math.PI*2*percent/100+.00001,'decorative strands cannot exceed completed arc');
  }
 }
 f.setProgress(0);assert.equal(points().length,0,'rerun clears the completed arc immediately');
 assert.equal(f.frames.size,0,'reduced motion never schedules animation');
});
test('animated progress updates immediately and keeps its clockwise extent under pointer motion',()=>{
 const f=fixture(false,0);
 assert.equal(f.draws.at(-1).length,0);
 f.setProgress(25);assert.equal(f.strokes.at(-1)[0].length,41);
 f.events.pointermove({clientX:40,clientY:150,pointerType:'mouse',timeStamp:100});
 f.events.pointermove({clientX:270,clientY:150,pointerType:'mouse',timeStamp:116});
 for(let i=0;i<70;i++)f.step();
 for(const [x,y] of f.draws.at(-1))assert.ok(x>=150-.001&&y<=150+.001,'no waveform outside the first quadrant at 25%');
 f.setProgress(50);assert.equal(f.strokes.at(-1)[0].length,81);
 f.setProgress(100);assert.equal(f.strokes.at(-1)[0].length,161);
 f.setProgress(0);assert.equal(f.draws.at(-1).length,0);
});
