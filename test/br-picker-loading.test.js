'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../media/start.css'),'utf8');
test('all role picker types display loading, stop on success or failure, and disable selection while waiting',()=>{
 const nodes=new Map();
 const node=()=>({dataset:{},attrs:{},disabled:false,value:'',textContent:'',classList:{toggle(k,v){this[k]=v;}},setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];},replaceChildren(...children){this.children=children;}});
 const $=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);};
 const ctx=vm.createContext({$,document:{createElement:node},renderUxProgress(){},renderUxTicketMenu(){},renderDeveloperBrRichPicker(){},setUxStatus(){},uxPipelineBusy:false,developerBrBusy:false,developerBrServerBusy:false,developerBrServerRunning:false});
 vm.runInContext(source.slice(source.indexOf('function roleBrPickerIds('),source.indexOf('function renderSharedBrProgress(')),ctx);
 for(const role of ['software-developer','ux-designer','project-manager','solution-architect','uat-tester']){
  const [id,progress]=ctx.roleBrPickerIds(role);
  ctx.setRoleBrPickerLoadState(role,'loading');
  assert.equal($(id).children[0].textContent,'Loading Business Requirements…');
  assert.equal($(id).disabled,true);assert.equal($(id).attrs['aria-busy'],'true');assert.equal($(progress+'Wrap').hidden,true);assert.equal($(progress+'Wrap').classList['atgv-br-loading'],true);
  ctx.setRoleBrPickerLoadState(role,'loaded');assert.equal($(id).attrs['aria-busy'],'false');assert.equal($(progress+'Wrap').classList['atgv-br-loading'],false);
  ctx.setRoleBrPickerLoadState(role,'error');assert.equal($(id).children[0].textContent,'Unable to load Business Requirements');assert.equal($(progress+'Wrap').classList['atgv-br-loading'],false);
 }
 assert.match(css,/@keyframes atgvBrSpinner/);assert.match(css,/width:14px;height:14px/);assert.match(css,/border-top-color:#2196f3/);assert.doesNotMatch(css,/@keyframes atgvBrLoadSweep/);
});

test('all BR picker variants use the same busy state and in-field spinner without a BA loading meter',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/lib/webview/dashboard-html.js'),'utf8');
 assert.match(html,/class="atgv-br-field"><select id="baJiraBrFilter"/);
 assert.match(html,/class="atgv-br-field"><select id="roleBrSelect"/);
 assert.doesNotMatch(html,/id="baBrLoadingProgressWrap"/);
 assert.match(css,/#uxTicketStatusPicker>button\[aria-busy="true"\]:after/);
 assert.match(css,/developer-br-picker-row:has\(>select\[aria-busy="true"\]\):before/);
 assert.match(css,/prefers-reduced-motion:reduce/);
});
