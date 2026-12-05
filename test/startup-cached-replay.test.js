'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
function fixture(){
 const a=source.indexOf('function replayCachedStartupReadiness('),b=source.indexOf('function requestStartupReadiness()',a);
 assert.ok(a>=0&&b>a);
 let time=0,frame,complete=false,renders=0;const progress=[],refresh={disabled:false},result={stacks:[{ready:true},{ready:false}]};
 const build=new Function('performance','requestAnimationFrame','$','startupScanPercent','renderStartupPage','renderStartupStackReadiness', 'let startupScanComplete=false;'+source.slice(a,b)+'return replayCachedStartupReadiness;');
 const replay=build({now:()=>time},fn=>{frame=fn;return 1;},()=>refresh,(p,label)=>progress.push({p,label}),()=>{},r=>{assert.equal(r,result);complete=true;renders++;});
 return {replay,result,refresh,progress,advance(ms){time=ms;const next=frame;frame=null;next?.();},complete:()=>complete,renders:()=>renders};
}
test('cached prerequisite replay completes after five seconds and preserves failed check evidence',()=>{
 const f=fixture();f.replay(f.result);assert.equal(f.progress.at(-1).p,0);assert.equal(f.refresh.disabled,true);
 for(const [ms,p] of [[1250,25],[2500,50],[3750,75],[4999,99]]){f.advance(ms);assert.equal(f.progress.at(-1).p,p);assert.equal(f.complete(),false);}
 f.advance(5000);assert.equal(f.complete(),true);assert.equal(f.refresh.disabled,false);assert.equal(f.renders(),1);
});
test('duplicate cached response does not restart an active replay',()=>{
 const f=fixture();f.replay(f.result);f.advance(2500);f.replay(f.result);f.advance(5000);assert.equal(f.renders(),1);
});
test('only cached completed scan results animate, real results and errors retain normal handling',()=>{
 assert.match(source,/if\(message.cached===true&&!message.error&&Array.isArray\(message.value\?\.stacks\)\)\{replayCachedStartupReadiness\(message.value\);return;\}/);
 assert.match(source,/const waitingForScan=startupPage===0&&\(!startupScanComplete/);
 const helper=source.slice(source.indexOf('function replayCachedStartupReadiness('),source.indexOf('function requestStartupReadiness()'));
 assert.doesNotMatch(helper,/send\(/);
});
