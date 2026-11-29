'use strict';
// Frozen v1 renderer: preserve bytes for previously reviewed revisions.
// Offline, in-memory simulation. The approved BR remains the business authority.
// The same DOM component is exported to the project repository. Only the
// injected data provider differs between Designer and Developer.
function memoryProvider(){
 let rows=[],next=1;
 return {list:()=>rows.map(row=>({...row})),create:value=>{rows.push({id:String(next++),value});},update:(id,value)=>{const row=rows.find(x=>x.id===id);if(!row)throw Error('Record not found.');row.value=value;},remove:id=>{rows=rows.filter(x=>x.id!==id);}};
}
function mount(c,root,provider){
 if(!root||!provider||['list','create','update','remove'].some(k=>typeof provider[k]!=='function'))throw Error('A CRUD root and explicit data provider are required.');
 const doc=root.ownerDocument||document;let records=[],disposed=false,busy=false,loadFailed=false;
 function node(tag,text){const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
 function btn(text,fn){const b=node('button',text);b.type='button';b.onclick=fn;return b;}
 const panel=node('section'),title=node('h1',c.screen),form=node('form'),label=node('label',c.field),input=node('input'),hint=node('small',c.min+'–'+c.max+' characters after trimming.'),row=node('div'),add=node('button','Add'),error=node('p'),list=node('div'),status=node('p');
 panel.className='atgv-approved-crud';input.id='crud-field';label.htmlFor=input.id;hint.id='crud-hint';input.setAttribute('aria-describedby',hint.id);row.className='row';add.type='submit';row.append(input,add);error.hidden=true;error.setAttribute('role','alert');error.className='error';status.setAttribute('role','status');list.className='list';
 function valid(value){const v=value.trim();return v.length>=c.min&&v.length<=c.max?v:null;}
 function invalid(message,field){message.textContent=c.field+' must contain '+c.min+'–'+c.max+' characters after trimming.';message.hidden=false;field.setAttribute('aria-invalid','true');field.focus();}
 function setBusy(value){busy=value;add.disabled=value||loadFailed;input.disabled=value||loadFailed;panel.setAttribute('aria-busy',String(value));}
 function failure(message){error.textContent=message;error.hidden=false;}
 function readRows(value){if(!Array.isArray(value)||value.some(x=>!x||typeof x.id!=='string'||!x.id||typeof x.value!=='string')||new Set(value.map(x=>x.id)).size!==value.length)throw Error('Invalid records returned by provider.');return value.map(x=>({...x}));}
 async function refresh(){try{const rows=readRows(await provider.list());if(disposed)return false;records=rows;loadFailed=false;draw();return true;}catch{if(disposed)return false;loadFailed=true;failure('Could not load records. Please retry.');draw();return false;}}
 async function perform(action,message,after){if(busy||disposed)return;setBusy(true);error.hidden=true;try{await action();if(disposed)return;if(after)after();if(await refresh())status.textContent=message;}catch{if(!disposed){loadFailed=true;failure('The request could not be completed or confirmed. Refresh before retrying.');draw();}}finally{if(!disposed)setBusy(false);}}
 function draw(){list.replaceChildren();if(loadFailed)list.append(btn('Retry',()=>perform(()=>{},'Records refreshed.')));if(!records.length){if(!loadFailed){const p=node('p',c.empty);p.className='empty';list.append(p);}return;}
  for(const record of records){const item=node('div'),details=node('div'),actions=node('div');item.className='item';actions.className='row';details.append(node('strong',record.value),node('small','ID: '+record.id));
   const edit=btn('Edit',()=>{if(busy||disposed||loadFailed)return;const editor=node('form'),lab=node('label',c.field),field=node('input'),msg=node('p'),save=node('button','Save');field.id='edit-'+record.id;lab.htmlFor=field.id;field.value=record.value;msg.hidden=true;msg.setAttribute('role','alert');save.type='submit';editor.append(lab,field,save,btn('Cancel',()=>{if(!busy)draw();}),msg);editor.onsubmit=async e=>{e.preventDefault();const v=valid(field.value);if(v===null)return invalid(msg,field);await perform(()=>provider.update(record.id,v),'Saved.');};item.replaceChildren(editor);field.focus();});
   const del=btn('Delete',()=>{if(!loadFailed)return perform(()=>provider.remove(record.id),'Deleted.');});edit.disabled=loadFailed;del.disabled=loadFailed;edit.setAttribute('aria-label','Edit '+record.value);del.setAttribute('aria-label','Delete '+record.value);actions.append(edit,del);item.append(details,actions);list.append(item);}
 }
 form.onsubmit=async e=>{e.preventDefault();if(busy||disposed||loadFailed)return;const v=valid(input.value);if(v===null)return invalid(error,input);await perform(()=>provider.create(v),'Added.',()=>{input.removeAttribute('aria-invalid');input.value='';});if(!disposed)input.focus();};
 form.append(label,hint,row,error);panel.append(title,form,list,status);root.append(panel);
 status.textContent='Loading…';setBusy(true);
 const ready=refresh().then(ok=>{if(!disposed){status.textContent=ok?'':'Unable to load records.';setBusy(false);}return ok;});
 return {ready,dispose(){disposed=true;if(typeof panel.remove==='function')panel.remove();else root.replaceChildren();}};
}
function css(contract,contrast){
 const p=contract.palette;
 return '.atgv-approved-crud{--bg:'+p.bg+';--surface:'+p.frame+';--ink:'+p.ink+';--line:'+p.line+';--accent:'+p.accent+';--button-ink:'+contrast(p.accent)+';--soft:'+p.soft+';--muted:'+p.muted+';font:14px/1.5 system-ui,sans-serif;box-sizing:border-box;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:20px}.atgv-approved-crud *{box-sizing:border-box}.atgv-approved-crud h1{font-size:18px;margin:0 0 12px}.atgv-approved-crud label{display:block;font-weight:600;margin-bottom:4px}.atgv-approved-crud small{display:block;color:var(--muted);margin-bottom:8px}.atgv-approved-crud .row,.atgv-approved-crud .item{display:flex;align-items:center;gap:8px}.atgv-approved-crud .row input{flex:1;min-width:0}.atgv-approved-crud input,.atgv-approved-crud button{font:inherit;border:1px solid var(--line);border-radius:7px;padding:10px}.atgv-approved-crud input{background:var(--surface);color:var(--ink);max-width:100%}.atgv-approved-crud button{background:var(--accent);color:var(--button-ink);cursor:pointer;font-weight:600}.atgv-approved-crud button:focus-visible,.atgv-approved-crud input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.atgv-approved-crud .list{margin-top:12px}.atgv-approved-crud .empty{background:var(--soft);border:1px dashed var(--line);padding:18px;text-align:center;color:var(--muted);border-radius:6px}.atgv-approved-crud .item{justify-content:space-between;border-bottom:1px solid var(--line);padding:12px 0;overflow-wrap:anywhere}.atgv-approved-crud .item>div:first-child{min-width:0}.atgv-approved-crud .error{border-left:3px solid var(--accent);padding:8px;background:var(--soft)}@media(max-width:480px){.atgv-approved-crud{padding:14px}.atgv-approved-crud .item{align-items:flex-start;flex-wrap:wrap}}';
}

function render(contract,{safeJson,htmlEscape,contrast,key}){
 const p=contract.palette;
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; connect-src \'none\'; form-action \'none\'; base-uri \'none\'"><title>'+htmlEscape(contract.screen)+' — Design simulation</title><style>'+
 'body{margin:0;background:'+p.bg+';color:'+p.ink+';font:14px/1.5 system-ui,sans-serif}header{padding:12px 20px;border-bottom:1px solid '+p.line+';background:'+p.frame+';color:'+p.muted+';font-size:12px}main{padding:24px 18px;max-width:1440px;margin:auto}@media(max-width:480px){main{padding:12px}}'+css(contract,contrast)+'</style></head><body><header>Design simulation · '+htmlEscape(key)+' · no application shell or live API loaded</header><main id="main"></main><script>('+mount.toString()+')('+safeJson(contract)+',document.getElementById("main"),('+memoryProvider.toString()+')());</script></body></html>';
}
// Freeze color contrast as part of the renderer version.
function contrast(hex){if(!/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(String(hex||'')))return '#252525';let h=hex.slice(1);if(h.length===3)h=h.split('').map(x=>x+x).join('');const l=[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*l[0]+.7152*l[1]+.0722*l[2]>.179?'#252525':'#ffffff';}
module.exports={render,mount,memoryProvider,css,contrast};
