'use strict';
// Offline proposal renderer. Never claim the actual project application or API is running.
const style=require('./repository-design-style');
const contracts=require('./ux-screen-contract');
const crud=require('./ux-crud-preview');
function describe(screen,source){
 const contract=contracts.resolve(screen,source);
 if(contract)return {kind:'crud',contract};
 const text=(screen.components||[]).join('\n');
 // Only create controls when the requirements explicitly list fields and a primary action.
 const match=text.match(/required fields\s*:\s*([^;\n]+);\s*primary button\s*:\s*([^.;\n]+)/i);
 if(!match)return null;
 const fields=match[1].split(/,\s*/).map(v=>v.trim()).filter(Boolean);
 if(!fields.length||fields.length>12||fields.some(v=>v.length>80))return null;
 return {kind:'create',fields,action:match[2].trim().slice(0,80)};
}
function browser(data,mount,memoryProvider){
 const root=document.getElementById('main'),nav=document.getElementById('nav');
 const providers=data.screens.map(()=>memoryProvider()),records=data.screens.map(()=>[]);
 const node=(tag,value)=>{const n=document.createElement(tag);if(value!==undefined)n.textContent=value;return n;};
 const buttons=[];
 function select(index){
  root.replaceChildren();buttons.forEach((button,i)=>{if(i===index)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');});
  const screen=data.screens[index],spec=screen.visual;
  if(spec?.kind==='crud'){mount(spec.contract,root,providers[index]);return;}
  root.append(node('h1',screen.name),node('p',screen.purpose));
  if(spec?.kind==='create'){
   const form=node('form'),status=node('p'),table=node('table'),thead=node('thead'),tbody=node('tbody'),heading=node('tr');
   status.setAttribute('role','status');
   const controls=spec.fields.map((field,i)=>{const label=node('label',field),input=node('input');input.id='field-'+i;label.htmlFor=input.id;input.required=true;label.append(input);form.append(label);
    if(/price|amount/i.test(field)){input.type='number';input.min='0';input.step='0.01';}else if(/quantity|count/i.test(field)){input.type='number';input.min='0';input.step='1';}return input;});
   const action=node('button',spec.action);action.type='submit';form.append(action);['ID',...spec.fields].forEach(v=>heading.append(node('th',v)));thead.append(heading);table.append(thead,tbody);
   function draw(){tbody.replaceChildren();if(!records[index].length){const row=node('tr'),cell=node('td','No records yet.');cell.colSpan=spec.fields.length+1;row.append(cell);tbody.append(row);}
    records[index].forEach((record,i)=>{const row=node('tr');[String(i+1),...record].forEach(v=>row.append(node('td',v)));tbody.append(row);});}
   form.addEventListener('submit',event=>{event.preventDefault();if(controls.some(input=>!input.value.trim())){status.textContent='Complete all required fields.';return;}records[index].push(controls.map(input=>input.value.trim()));form.reset();draw();status.textContent='Record added to local mock data.';});
   root.append(form,status,table);draw();
  }else{
   root.append(node('p','Specification only: no supported visual contract for this screen.'));
   const list=node('ul');screen.components.forEach(v=>list.append(node('li',v)));root.append(list);
  }
 }
 data.screens.forEach((screen,index)=>{const button=node('button',screen.name);button.type='button';button.onclick=()=>select(index);buttons.push(button);nav.append(button);});select(0);
}
function render(record,{safeJson,htmlEscape}){
 const palette=style.palette(record.repositorySource),data={screens:record.prototype.screens.map(screen=>({name:String(screen.name),purpose:String(screen.purpose||''),components:(screen.components||[]).map(String),visual:describe(screen,record.repositorySource)}))};
 const css='*{box-sizing:border-box}body{margin:0;color:'+palette.ink+';background:'+palette.bg+';font:16px/1.5 "Open Sans",Arial,sans-serif}header{padding:16px 20px;border-bottom:1px solid '+palette.line+';background:'+palette.top+';font-size:13px}section.shell{display:grid;grid-template-columns:234px minmax(0,1fr);min-height:calc(100vh - 58px)}nav{border-right:1px solid '+palette.line+';padding:16px 8px;background:'+palette.frame+'}nav button{width:100%;text-align:left;background:transparent;color:'+palette.ink+';margin:3px 0}nav button[aria-current=page]{background:'+palette.chip+';border-left:4px solid '+palette.accent+'}main{padding:36px clamp(18px,4.6vw,68px);min-width:0}h1{font-size:36px;margin:0 0 12px}form{display:flex;align-items:end;flex-wrap:wrap;gap:16px;margin:24px 0}label{display:grid;gap:6px;flex:1;min-width:160px}input,button{font:inherit;padding:10px 14px;border-radius:8px;border:1px solid '+palette.line+'}input{background:'+palette.frame+';color:'+palette.ink+';min-width:0}button{cursor:pointer;background:'+palette.accent+';color:'+style.contrast(palette.accent)+'}table{width:100%;border-collapse:collapse;overflow-wrap:anywhere}th,td{text-align:left;border-bottom:1px solid '+palette.line+';padding:12px}button:focus-visible,input:focus-visible{outline:2px solid '+palette.accent+';outline-offset:2px}@media(max-width:700px){section.shell{display:block}nav{display:flex;gap:4px;overflow:auto;border-right:0}nav button{width:auto;white-space:nowrap}main{padding:20px}}';
 const contractCss=data.screens.filter(s=>s.visual?.kind==='crud').map(s=>crud.css(s.visual.contract,style.contrast)).join('');
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; connect-src \'none\'; form-action \'none\'; base-uri \'none\'"><title>Repository design simulation</title><style>'+css+contractCss+'</style></head><body><header>Design simulation · '+htmlEscape(record.key)+' · repository colors, local mock data; original application shell and API not loaded</header><section class="shell"><nav id="nav" aria-label="Proposed screens"></nav><main id="main"></main></section><script>('+browser.toString()+')('+safeJson(data)+','+crud.mount.toString()+','+crud.memoryProvider.toString()+');</script></body></html>';
}
module.exports={describe,render};
