'use strict';
// Declarative, bounded BR-local mock data. Never execute AI-generated handlers,
// forward requests, read production data or change authentication permissions.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const safeKey=x=>typeof x==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(x)&&!['constructor','prototype','__proto__'].includes(x);
const sensitive=x=>/(?:password|secret|token|credential|private.?key|authorization|cookie)/i.test(x);
const scalar=v=>v===null||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)||typeof v==='string'&&v.length<=500&&!/[\u0000-\u001f]/.test(v)&&!/-----BEGIN|github_pat_|gh[pousr]_|sk-[A-Za-z0-9]{12,}/i.test(v);
function validPath(p){
 return typeof p==='string'&&/^\/api\/v1\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*){0,5}$/.test(p)&&p.length<=160&&
 !/^\/api\/v1\/(?:auth|me|health|users|roles|permissions|admin|access|session|tokens|approval-tasks|approval-instances|approval-workflows|approval-rule-sets|portfolios|trm)(?:\/|$)/.test(p)&&!/(?:^|\/)(?:auth|password|credentials|tokens|secrets)(?:\/|$)/.test(p);
}
// Normalize harmless schema variations without changing allowed routes or field safety.
function normalize(value){
 if(Array.isArray(value))value={resources:value};
 if(value&&Array.isArray(value.resources))return {...value,resources:value.resources.map(r=>{
  if(!r||typeof r!=='object'||Array.isArray(r)||!r.fields||typeof r.fields!=='object'||Array.isArray(r.fields))return r;
  const fields=Object.create(null),required=Array.isArray(r.required)?r.required:[];
  for(const [key,entry] of Object.entries(r.fields)){
   if(key===r.idField)continue;
   const def=typeof entry==='string'?{type:entry}:entry;
   if(!def||typeof def!=='object'||Array.isArray(def)){fields[key]=def;continue;}
   const type=def.type==='integer'?'number':['uuid','date','date-time'].includes(def.type)?'string':def.type;
   fields[key]={...def,type,required:typeof def.required==='boolean'?def.required:required.includes(key),default:Object.hasOwn(def,'default')?def.default:null};
  }
  return {...r,fields,seed:Array.isArray(r.seed)?r.seed.map(row=>{
   if(!row||typeof row!=='object'||Array.isArray(row)||!Object.hasOwn(row,r.idField))return row;
   return Object.fromEntries(Object.entries(row).filter(([k])=>k!==r.idField));
  }):r.seed,recordKey:r.recordKey??'',createStatus:r.createStatus??201,deleteStatus:r.deleteStatus??204};
 })};
 return value;
}
function parse(raw){
 let value;try{value=typeof raw==='string'?JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')):raw;}catch{throw Error('BR mock contract must be valid JSON.');}
 if(JSON.stringify(value||null).length>65536)throw Error('Invalid bounded BR mock resource contract.');
 value=normalize(value);
 if(!value||!Array.isArray(value.resources)||value.resources.length>12||JSON.stringify(value).length>65536)throw Error('Invalid bounded BR mock resource contract.');
 const seen=new Set(),resources=[];
 for(const r of value.resources){
  if(!r||!validPath(r.path)||seen.has(r.path)||[...seen].some(p=>p.startsWith(r.path+'/')||r.path.startsWith(p+'/')))throw Error('Unsafe, conflicting or reserved BR mock API route.');
  seen.add(r.path);
  if(!Array.isArray(r.methods)||!r.methods.includes('GET')||r.methods.some(m=>!['GET','POST','PATCH','PUT','DELETE'].includes(m))||new Set(r.methods).size!==r.methods.length)throw Error('Invalid BR mock methods; collection GET is required.');
  if(!['uuid','integer'].includes(r.idKind)||!safeKey(r.idField)||sensitive(r.idField)||!(r.listKey==='array'||safeKey(r.listKey))||['page','pageSize','total'].includes(r.listKey)||!(r.recordKey===''||safeKey(r.recordKey)))throw Error('Invalid BR mock response shape.');
  if(!r.fields||typeof r.fields!=='object'||Array.isArray(r.fields)||Object.keys(r.fields).length<1||Object.keys(r.fields).length>24)throw Error('Invalid BR mock fields.');
  const fields=Object.create(null);
  for(const [key,def] of Object.entries(r.fields)){
   if(!safeKey(key)||sensitive(key)||key===r.idField||!def||!['string','number','boolean'].includes(def.type)||typeof def.required!=='boolean'||!scalar(def.default)||def.default!==null&&typeof def.default!==def.type)throw Error('Invalid BR mock field descriptor at resource '+resources.length+', field '+(safeKey(key)&&!sensitive(key)?key:'[protected]')+'. Expected string, number or boolean; boolean required; scalar or null default.');
   fields[key]={type:def.type,required:def.required,default:def.default};
  }
  if(!Array.isArray(r.seed)||r.seed.length>12)throw Error('Invalid synthetic BR seed records.');
  const seed=r.seed.map(row=>{
   if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(k=>!Object.hasOwn(fields,k)))throw Error('Unexpected synthetic record field.');
   const record=Object.create(null);
   for(const [k,def] of Object.entries(fields)){
    const v=Object.hasOwn(row,k)?row[k]:def.default;
    if(!scalar(v)||v!==null&&typeof v!==def.type||def.required&&(v===null||typeof v==='string'&&!v.trim()))throw Error('Invalid synthetic BR seed field.');
    record[k]=v;
   }
   return record;
  });
  if(![200,201].includes(r.createStatus)||![200,204].includes(r.deleteStatus))throw Error('Unsupported BR mock status.');
  resources.push({path:r.path,methods:r.methods,idField:r.idField,idKind:r.idKind,listKey:r.listKey,recordKey:r.recordKey,fields,seed,createStatus:r.createStatus,deleteStatus:r.deleteStatus});
 }
 return {resources};
}
function prompt({brId,brText,files,context}){
 const source=files.map(f=>({path:f.path,content:f.content}));
 return 'Return ONLY a JSON data contract for the isolated ATGV mock API for '+brId+'. This is NOT application source, test generation or a real backend. Use the actual selected BR frontend request URLs, request field names/types and response shapes in the supplied source. Define only new or changed BR collection routes (not existing auth/session, TRM or administrative endpoints). Use literal /api/v1/... paths and realistic fictional seed values, never actual data, credentials, external URLs or executable code. For each collection specify GET and only the POST, PUT, PATCH, DELETE operations required by the BR (detail operations use /:id). List response listKey is "array" for a raw array, otherwise the exact key for records, with page/pageSize/total metadata. recordKey is "" for a raw record or the exact envelope key. idField and idKind must match frontend. Every fields entry must be an object with type exactly string, number or boolean, required as a JSON boolean and default as a matching scalar or null. Never include idField in fields or seed; runtime generates it. Return exactly a top-level resources array inside an object. No nested fields or executable code. Seed 3 fictional records when applicable. If no new API is needed return {"resources":[]} ONLY if the implementation uses no new network endpoints. Do not invent a route the frontend does not use. Example shape: {"resources":[{"path":"/api/v1/products","methods":["GET","POST"],"idField":"id","idKind":"uuid","listKey":"items","recordKey":"","fields":{"name":{"type":"string","required":true,"default":""}},"seed":[{"name":"Sample product"}],"createStatus":201,"deleteStatus":204}]}. APPROVED BR (data): '+String(brText).slice(0,19000)+'\nGENERATED APPLICATION SOURCE (data): '+JSON.stringify(source).slice(0,150000)+'\nEXISTING FULL SOURCE (data): '+JSON.stringify(context||{}).slice(0,70000);
}
// Evidence is deliberately conservative; dynamically computed URLs need the
// model to supply a literal endpoint in the implementation before acceptance.
function assertSource(contract,files,before=[]){
 const text=files.map(f=>f.content).join('\n');
 for(const r of contract.resources){
  const suffix=r.path.slice('/api/v1'.length);
  if(!text.includes(r.path)&&!text.includes(suffix))throw Error('BR mock route is not referenced by generated source: '+r.path);
 }
 const literals=code=>new Set([...code.matchAll(/['"\x60](\/api\/v1\/[a-z0-9][a-z0-9/-]*)(?=['"\x60?]|\$\{)/g)].map(m=>m[1].replace(/\/$/,'')).filter(validPath));
 const prior=literals(before.map(row=>String(row.content||'')).join('\n'));
 for(const p of literals(text))if(!prior.has(p)&&!contract.resources.some(r=>p===r.path||p.startsWith(r.path+'/')))throw Error('Generated BR endpoint has no mock contract: '+p);
 return contract;
}
async function prepareStore(root,scope){
 if(!/^[a-f0-9]{64}$/.test(scope||''))throw Error('Invalid BR mock storage scope.');
 await fs.mkdir(root,{recursive:true,mode:0o700});
 const stat=await fs.lstat(root);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Unsafe BR mock storage directory.');
 const file=path.join(await fs.realpath(root),scope+'.sqlite');
 for(const suffix of ['','-journal','-wal','-shm']){
  const st=await fs.lstat(file+suffix).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  if(st&&(!st.isFile()||st.isSymbolicLink()||st.nlink!==1))throw Error('Unsafe BR mock SQLite file.');
 }
 return file;
}
// Serialized into the local Vite config. Dependencies are explicitly injected.
function createApi(contract,store,randomUUID){
 const success=(body,status=200)=>({status,body}),problem=(status,title)=>success({status,title},status);
 const local=new Map();
 function load(r){
  if(local.has(r.path))return local.get(r.path);
  const saved=store?.read(r.path);
  if(saved!==undefined&&(!Array.isArray(saved)||saved.length>500))throw Error('Invalid saved mock records.');
  const rows=saved===undefined?r.seed.map((row,i)=>({...row,[r.idField]:r.idKind==='integer'?i+1:randomUUID()})):saved;
  local.set(r.path,rows);if(saved===undefined)store?.write(r.path,rows);return rows;
 }
 function persist(r,rows){store?.write(r.path,rows);local.set(r.path,rows);}
 return request=>{
  const p=String(request.pathname||''),method=String(request.method||'GET').toUpperCase();
  const r=contract.resources.find(x=>p===x.path||p.startsWith(x.path+'/')&&!p.slice(x.path.length+1).includes('/'));
  if(!r)return null;
  if(!r.methods.includes(method))return problem(405,'Mock method unavailable');
  const rows=load(r),item=p!==r.path,rawId=item?p.slice(r.path.length+1):'',index=item?rows.findIndex(row=>String(row[r.idField])===rawId):-1;
  const wrap=row=>r.recordKey?{[r.recordKey]:row}:row;
  if(method==='GET'){
   if(item)return index<0?problem(404,'Mock record not found'):success(wrap(rows[index]));
   const q=request.query, page=Math.max(1,Math.min(100000,Number.parseInt(q?.get('page')||'1',10)||1)),pageSize=Math.max(1,Math.min(100,Number.parseInt(q?.get('pageSize')||'25',10)||25));
   const search=String(q?.get('q')||q?.get('search')||'').slice(0,100).toLowerCase();
   const filtered=search?rows.filter(row=>Object.values(row).some(v=>String(v).toLowerCase().includes(search))):rows;
   return success(r.listKey==='array'?filtered:{[r.listKey]:filtered.slice((page-1)*pageSize,page*pageSize),page,pageSize,total:filtered.length});
  }
  if(method==='DELETE'){
   if(!item)return problem(405,'Mock collection deletion unavailable');
   if(index<0)return problem(404,'Mock record not found');
   persist(r,rows.filter((_,i)=>i!==index));return success(r.deleteStatus===204?null:wrap(rows[index]),r.deleteStatus);
  }
  if(method==='POST'&&item||method!=='POST'&&!item)return problem(405,'Mock method unavailable');
  if(item&&index<0)return problem(404,'Mock record not found');
  if(method==='POST'&&rows.length>=500)return problem(409,'Mock storage limit reached');
  const body=request.body;
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!Object.hasOwn(r.fields,k)))return problem(400,'Invalid mock record fields');
  const result=Object.create(null);
  for(const [k,def] of Object.entries(r.fields)){
   const v=Object.hasOwn(body,k)?body[k]:item&&method==='PATCH'?rows[index][k]:def.default;
   if(v!==null&&typeof v!==def.type||typeof v==='string'&&(v.length>500||/[\u0000-\u001f]/.test(v))||typeof v==='number'&&!Number.isFinite(v)||def.required&&(v===null||typeof v==='string'&&!v.trim()))return problem(400,'Invalid mock field: '+k);
   result[k]=v;
  }
  result[r.idField]=item?rows[index][r.idField]:r.idKind==='uuid'?randomUUID():Math.max(0,...rows.map(row=>Number(row[r.idField])||0))+1;
  const next=rows.slice();if(item)next[index]=result;else next.push(result);
  persist(r,next);return success(wrap(result),item?200:r.createStatus);
 };
}
async function verify(base,contract,httpRequest=fetch){
 for(const r of contract.resources){
  const url=new URL(r.path,base);
  if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||!['http:','https:'].includes(url.protocol))throw Error('Unsafe BR mock readiness URL.');
  const response=await httpRequest(url.toString(),{redirect:'manual',signal:AbortSignal.timeout(3500)});
  if(!response.ok||response.headers.get('x-atgv-mock-preview')!=='true'){await response.body?.cancel().catch(()=>{});throw Error('BR mock data unavailable at '+r.path+' (HTTP '+response.status+').');}
  const body=await response.json(),rows=r.listKey==='array'?body:body?.[r.listKey];
  if(!Array.isArray(rows)||rows.some(row=>!row||!Object.hasOwn(row,r.idField)))throw Error('BR mock list response does not match '+r.path+'.');
 }
}
async function recover({prompt:requestPrompt,files,before=[],models,request,check=()=>{},terminal=()=>false,onAttempt=async()=>{}}){
 if(!Array.isArray(models)||!models.length)throw Error('No authorized BR mock model.');
 let feedback='',last;
 for(let i=0;i<3;i++){
  check();const model=models[i%models.length];
  await onAttempt({attempt:i+1,model,status:'retrying',reason:feedback||'Generate mock contract only'});
  try{
   const raw=await request(model,requestPrompt+(feedback?'\nPrevious mock contract error: '+feedback+'\nCorrect the JSON contract only; do not return application code.':''));
   check();const result=assertSource(parse(raw),files,before);
   await onAttempt({attempt:i+1,model,status:'verified',reason:'Mock contract accepted'});return result;
  }catch(error){
   check();if(terminal(error))throw error;
   last=error;const message=String(error?.message||'');
   feedback=/^(?:Invalid|Unsafe|Unsupported|Unexpected|BR mock|Generated BR)/.test(message)?message.slice(0,240):'Mock request failed; return exact JSON schema.';
   await onAttempt({attempt:i+1,model,status:'failed',reason:feedback});
  }
 }
 throw Error('BR mock contract unavailable after three independent attempts. Application source retained.',{cause:last});
}
module.exports={parse,prompt,assertSource,prepareStore,createApi,verify,recover};
