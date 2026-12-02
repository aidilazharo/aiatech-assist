'use strict';
// Static, bounded local repository study. Never execute source or read .env.
// Only simple OpenAPI GET response schemas become synthetic mock fixtures.
const fs=require('node:fs/promises'),path=require('node:path');
const MAX_FILES=400,MAX_BYTES=256*1024,MAX_ROUTES=100;
const skip=new Set(['node_modules','dist','build','coverage','vendor','atgv-preview','assets','public','fixtures','__tests__']);
function synthetic(schema,doc,depth=0,refs=new Set()){
 if(!schema||typeof schema!=='object'||depth>8)throw Error('Unsupported schema');
 if(schema.$ref){
  const ref=schema.$ref;
  if(typeof ref!=='string'||!ref.startsWith('#/components/schemas/')||refs.has(ref))throw Error('Unsupported schema reference');
  const name=ref.slice('#/components/schemas/'.length).replace(/~1/g,'/').replace(/~0/g,'~');
  if(!Object.hasOwn(doc.components?.schemas||{},name))throw Error('Unknown schema reference');
  return synthetic(doc.components.schemas[name],doc,depth+1,new Set([...refs,ref]));
 }
 if(schema.oneOf||schema.anyOf||schema.allOf||schema.not||schema.pattern||schema.const!==undefined||schema.enum||schema.minimum!==undefined||schema.maximum!==undefined||schema.exclusiveMinimum!==undefined||schema.exclusiveMaximum!==undefined||schema.multipleOf||schema.minLength||schema.maxLength!==undefined||schema.minItems||schema.minProperties||schema.maxProperties!==undefined)throw Error('Unsupported schema constraint');
 if(schema.type==='object'||schema.properties){
  const entries=Object.entries(schema.properties||{});
  if(entries.length>50||schema.additionalProperties&&typeof schema.additionalProperties==='object')throw Error('Unsupported object schema');
  const out=Object.create(null);
  for(const [key,value] of entries){
   if(!/^[A-Za-z0-9_.-]{1,80}$/.test(key)||['__proto__','constructor','prototype'].includes(key))throw Error('Unsafe property name');
   if(value.writeOnly)continue;
   out[key]=synthetic(value,doc,depth+1,refs);
  }
  if((schema.required||[]).some(key=>!Object.hasOwn(out,key)&&!schema.properties?.[key]?.writeOnly))throw Error('Missing required property');
  return out;
 }
 if(schema.type==='array')return [];
 if(schema.type==='boolean')return false;
 if(['integer','number'].includes(schema.type))return 0;
 if(schema.type==='null')return null;
 if(schema.type==='string'){
  if(schema.format==='uuid')return '00000000-0000-4000-8000-000000000001';
  if(schema.format==='date-time')return '2026-01-01T00:00:00Z';
  if(schema.format==='date')return '2026-01-01';
  if(schema.format==='email')return 'mock@preview.invalid';
  if(schema.format==='uri'||schema.format==='url')return 'https://preview.invalid/';
  if(schema.format&&!['password'].includes(schema.format))throw Error('Unsupported format');
  return 'MOCK';
 }
 throw Error('Unknown schema type');
}
function fixtures(doc){
 const out=Object.create(null);
 if(!/^3\./.test(String(doc?.openapi||'')))return out;
 for(const [route,operations] of Object.entries(doc.paths||{}).slice(0,MAX_ROUTES)){
  if(!/^\/api\/[A-Za-z0-9_./-]+$/.test(route)||route.includes('..')||/\/(?:auth|login|logout|token|password|session)(?:\/|$)/i.test(route))continue;
  const schema=operations?.get?.responses?.['200']?.content?.['application/json']?.schema;
  try{const value=synthetic(schema,doc);if(JSON.stringify(value).length<=32768)out[route]=value;}catch{}
 }
 return out;
}
async function study(root){
 const found=new Map(),conflicts=new Set(),routes=new Set();let visited=0,read=0,dirs=0,total=0;
 async function walk(dir,depth){
  if(depth>6||visited>=MAX_FILES||dirs++>=200||total>=8*1024*1024)return;
  const entries=await fs.readdir(dir,{withFileTypes:true}).catch(()=>[]);
  for(const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))){
   if(visited>=MAX_FILES||total>=8*1024*1024)break;
   if(entry.name.startsWith('.')||skip.has(entry.name)||entry.isSymbolicLink())continue;
   const file=path.join(dir,entry.name);
   if(entry.isDirectory()){await walk(file,depth+1);continue;}
   if(!entry.isFile()||!(/^(?:openapi|swagger)(?:[._-][\w-]+)?\.json$/i.test(entry.name)||/\.[cm]?[jt]sx?$/.test(entry.name)))continue;
   visited++;
   const st=await fs.lstat(file).catch(()=>null);
   if(!st?.isFile()||st.isSymbolicLink()||st.size>MAX_BYTES)continue;
   const source=await fs.readFile(file,'utf8').catch(()=>'');read++;total+=st.size;
   if(entry.name.endsWith('.json')){
    try{for(const [route,value] of Object.entries(fixtures(JSON.parse(source)))){
     if(found.has(route)&&JSON.stringify(found.get(route))!==JSON.stringify(value))conflicts.add(route);
     else if(found.size<MAX_ROUTES)found.set(route,value);
    }}catch{}
   }else for(const match of source.matchAll(/['"\x60](\/api\/[A-Za-z0-9_./-]+)['"\x60]/g)){if(routes.size<MAX_ROUTES)routes.add(match[1]);}
  }
 }
 await walk(root,0);
 const responses=Object.fromEntries([...found].filter(([key])=>!conflicts.has(key)));
 return {filesStudied:read,routes:[...routes].sort(),responses,unresolved:[...routes].filter(route=>!Object.hasOwn(responses,route)).sort(),conflicts:[...conflicts]};
}
module.exports={study,fixtures};
