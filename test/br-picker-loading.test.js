'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../media/start.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../media/atgv-consistency.css'),'utf8');
test('all role picker types display loading, stop on success or failure, and disable selection while waiting',()=>{
 const nodes=new Map();
 const node=()=>({dataset:{},attrs:{},disabled:false,value:'',textContent:'',classList:{toggle(k,v){this[k]=v;},contains(k){return !!this[k];}},setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];},replaceChildren(...children){this.children=children;}});
 const $=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);};
 const ctx=vm.createContext({$,document:{createElement:node},renderUxProgress(){},renderUxTicketMenu(){},renderDeveloperBrRichPicker(){},setUxStatus(){},uxPipelineBusy:false,developerBrBusy:false,developerBrServerBusy:false,developerBrServerRunning:false});
 vm.runInContext(source.slice(source.indexOf('function roleBrPickerIds('),source.indexOf('function renderSharedBrProgress(')),ctx);
 for(const role of ['software-developer','ux-designer','project-manager','solution-architect','uat-tester']){
  const [id,progress]=ctx.roleBrPickerIds(role);
  ctx.setRoleBrPickerLoadState(role,'loading');
  assert.equal($(id).children[0].textContent,'Loading Business Requirements…');
  assert.equal($(id).disabled,true);assert.equal($(id).attrs['aria-busy'],'true');assert.equal($(progress+'Wrap').hidden,true);assert.equal($(progress+'Wrap').classList['atgv-br-loading'],true);
  ctx.setRoleBrPickerLoadState(role,'loaded');assert.equal($(id).attrs['aria-busy'],'false');assert.equal($(progress+'Wrap').classList['atgv-br-loading'],false);
  const existing=node();existing.value='TC-1';existing.textContent='BR-001 · Example';
  $(id).replaceChildren(existing);$(id).value='TC-1';$(id).disabled=false;
  ctx.setRoleBrPickerLoadState(role,'refreshing');
  assert.equal($(id).attrs['aria-busy'],'true');assert.equal($(id).disabled,false);assert.equal($(id).value,'TC-1');assert.equal($(id).children[0],existing);
  ctx.setRoleBrPickerLoadState(role,'loaded');assert.equal($(id).attrs['aria-busy'],'false');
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
 assert.match(css,/developer-br-picker-row:not\(\.developer-br-rich-picker\):has\(>select\[aria-busy="true"\]\):before/);
 assert.match(css,/developer-br-rich-picker>\.developer-br-rich-trigger\[aria-busy="true"\]:after/);
 assert.match(css,/developer-br-rich-picker:has\(>\.developer-br-rich-trigger\[aria-busy="true"\]\):after\{content:none\}/);
 assert.match(css,/developer-br-rich-trigger\[aria-busy="true"\]:disabled\{opacity:1\}/);
 assert.match(css,/prefers-reduced-motion:reduce/);
});

test('native role, Developer and UI/UX selectors start with a visible loading state',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/lib/webview/dashboard-html.js'),'utf8');
 for(const id of ['roleBrSelect','developerBrSelect','uxSelectedTicket']){
  assert.match(html,new RegExp('<select id="'+id+'"[^>]*data-br-load-state="loading"[^>]*aria-busy="true"[^>]*disabled><option value="">Loading Business Requirements…'));
 }
 assert.match(html,/class="atgv-br-field atgv-ux-br-field"><select id="uxSelectedTicket"/);
 assert.match(html,/class="atgv-br-field"><select id="pmBrFilter"/);
 assert.match(css,/select\[aria-busy="true"\]:not\(\[hidden\]\)/);
 assert.match(source,/setRoleBrPickerLoadState\(roleJiraRole,msg\.syncing\?'refreshing':'loaded'\)/);
});
test('PM filter preserves selection through loading and reports an empty failure',()=>{
 const start=source.indexOf("const pmBrPicker=$('pmBrFilter')");
 const end=source.indexOf("const typeFilter=",start);
 assert.ok(start>=0&&end>start);
 const opts=[{value:'',textContent:'All BRs'},{value:'BR-001',textContent:'BR-001'}];
 const picker={dataset:{},options:opts,value:'BR-001',disabled:false,attrs:{},setAttribute(k,v){this.attrs[k]=v;}};
 const make=tag=>({tagName:tag.toUpperCase(),children:[],append(...nodes){this.children.push(...nodes);}});
 picker.replaceChildren=function(){this.options.length=0;};picker.append=function(node){this.options.push(...(node.tagName==='OPTGROUP'?node.children:[node]));};
 const ctx=vm.createContext({$:()=>picker,document:{createElement:make},ATGVCompletedBRHistory:require('../media/completed-br-history'),scoped:true,jiraInventoryRunning:true,jiraInventoryError:'',items:[{_brRefs:[{label:'BR-001'}]}],pmOptionList(){}});
 vm.runInContext('{'+source.slice(start,end)+'}',ctx);
 assert.equal(picker.options[0].textContent,'Loading Business Requirements…');assert.equal(picker.disabled,true);assert.equal(picker.attrs['aria-busy'],'true');
 ctx.jiraInventoryRunning=false;vm.runInContext('{'+source.slice(start,end)+'}',ctx);
 assert.equal(picker.value,'BR-001');assert.equal(picker.disabled,false);assert.equal(picker.attrs['aria-busy'],'false');
 ctx.jiraInventoryError='offline';ctx.items=[];vm.runInContext('{'+source.slice(start,end)+'}',ctx);
 assert.equal(picker.options[0].textContent,'Unable to load Business Requirements');
});

test('BR dropdown rows hide the adjacent completion bar and percentage in every role',()=>{
 assert.match(css,/#workView \.atgv-task-picker-line>\.atgv-br-picker-progress\{display:none!important\}/);
 assert.match(css,/@keyframes atgvBrSpinner/);
 assert.match(css,/#uxTicketStatusPicker>button\[aria-busy="true"\]:after/);
 assert.match(css,/developer-br-rich-picker>\.developer-br-rich-trigger\[aria-busy="true"\]:after/);
});
