'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const js=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../src/lib/webview/dashboard-html.js'),'utf8');
function fixture(){
 const nodes=new Map(),classes=new Set(['gate-mode']);
 const node=id=>{if(!nodes.has(id))nodes.set(id,{style:{},dataset:{},attrs:{},hidden:true,inert:false,textContent:'',setAttribute(k,v){this.attrs[k]=v;}});return nodes.get(id);};
 const document={body:{classList:{add:n=>classes.add(n),remove:n=>classes.delete(n),contains:n=>classes.has(n)}}};
 for(const id of ['appHeader','projectOpeningView'])node(id).appendChild=child=>{child.parentElement=node(id);};
 node('myWorkHeaderWave').parentElement=node('appHeader');
 const extract=(a,b)=>{const i=js.indexOf(a),j=js.indexOf(b,i);assert.ok(i>=0&&j>i);return js.slice(i,j);};
 const context={document,$:node,workspaceOpened:false,gateBusy:true,activeId:'project',view:'gate'};
 context.setView=next=>{context.view=next;context.syncMyWorkHeaderWaveHost();};
 vm.createContext(context);
 vm.runInContext(extract('function syncMyWorkHeaderWaveHost(){','function showTopNotification(item){')+extract('function showProjectOpeningShell(){','function launchFromGate(')+extract('function renderHeaderSync(value){','function renderLiveRemoteState('),context);
 return {context,node,classes};
}
test('project opens in main shell and header progress takes priority over remote sync',()=>{
 const {context:c,node,classes}=fixture();
 c.gateOpeningPercent(5,'Selecting project…');
 assert.equal(c.view,'projectOpening');assert.equal(classes.has('gate-mode'),false);
 assert.equal(node('atgvWorkspaceSidebar').inert,true);assert.equal(node('contentPane').inert,true);
 assert.equal(node('atgvHeaderSyncFill').style.width,'5%');
 c.gateOpeningPercent(80,'Opening project…');
 c.renderHeaderSync({projectId:'project',phase:'running',results:{Jira:1},errors:{}});
 assert.equal(node('atgvHeaderSyncFill').style.width,'80%');
 assert.equal(node('atgvHeaderOpeningStatus').textContent,'Opening project… 80%');
 c.workspaceOpened=true;c.gateBusy=false;c.finishProjectOpeningShell();
 assert.equal(node('contentPane').inert,false);assert.equal(node('atgvWorkspaceSidebar').inert,false);
 c.gateOpeningPercent(100,'Project ready');c.finishProjectOpeningProgress();
 assert.equal(node('atgvHeaderSyncFill').style.width,'100%');
 assert.equal(node('atgvHeaderOpeningStatus').hidden,true);
 c.renderHeaderSync({projectId:'project',phase:'running',results:{Jira:1},errors:{}});
 assert.equal(node('atgvHeaderSyncFill').style.width,'50%');
});
test('failure releases header ownership and unlocks shell for returning to project picker',()=>{
 const {context:c,node,classes}=fixture();
 c.gateOpeningPercent(45,'Preparing workspace…');
 c.finishProjectOpeningProgress();c.renderHeaderSync(null);c.finishProjectOpeningShell();
 assert.equal(node('atgvHeaderSyncFill').style.width,'0%');assert.equal(classes.has('project-opening-mode'),false);
 assert.equal(node('contentPane').inert,false);
 assert.match(js,/if\(m.type==='openingError'\).*showGate\(\)/);
 assert.doesNotMatch(html,/id="gateProgress"/);
});

test('the original AI waveform stays in the top bar throughout opening and failure',()=>{
 const {context:c,node,classes}=fixture();
 const original=node('myWorkHeaderWave');
 assert.equal(original.parentElement,node('appHeader'));
 c.gateOpeningPercent(45,'Preparing workspace…');
 assert.equal(original.parentElement,node('appHeader'));
 c.gateOpeningPercent(80,'Opening project…');
 c.syncMyWorkHeaderWaveHost();
 assert.equal(original.parentElement,node('appHeader'));
 c.finishProjectOpeningShell();
 assert.equal(original.parentElement,node('appHeader'));
 c.gateOpeningPercent(10,'Retrying…');
 assert.equal(original.parentElement,node('appHeader'));
 c.finishProjectOpeningProgress();c.finishProjectOpeningShell();
 assert.equal(original.parentElement,node('appHeader'));
 assert.equal(classes.has('project-opening-mode'),false);
});
test('opening waveform remains anchored to the header and respects reduced motion',()=>{
 const css=fs.readFileSync(path.join(__dirname,'../media/atgv-consistency.css'),'utf8');
 const headerCss=fs.readFileSync(path.join(__dirname,'../media/atgv-mywork-ai.css'),'utf8');
 const wave=fs.readFileSync(path.join(__dirname,'../media/atgv-mywork-wave-chat.js'),'utf8');
 assert.doesNotMatch(css,/atgv-project-wave-down|#projectOpeningView #myWorkHeaderWave/);
 assert.ok(headerCss.includes('body.project-opening-mode:not(.gate-mode) #appHeader #myWorkHeaderWave.mywork-header-wave{display:block}'));
 assert.ok(wave.includes("const projectOpening=document.body.classList.contains('project-opening-mode')"));
 assert.ok(wave.includes('||globalAiActive||projectOpening'));
 assert.ok(wave.includes('targetHeight=reduceMotion?0:Math.min(.17,10/Math.max(h,1))'));
 assert.equal((html.match(/id="atgvMyWorkAiOrb"/g)||[]).length,1);
});
