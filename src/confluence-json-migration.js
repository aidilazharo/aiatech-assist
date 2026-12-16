'use strict';
// Isolated one-time legacy conversion. No legacy encoding is written.
const {encodeJsonBlock,readJsonBlock}=require('./confluence-json-record');
const crypto=require('node:crypto');
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const specs=[
 {title:/^ATGV · BR Cycle · ([a-z][a-z0-9-]{0,48}) · (BR-DRAFT-[a-f0-9-]{36})$/i,marker:'ATGV-BR-STATE-V1:',max:900000,valid:(v,m)=>v.schema===1&&v.projectId===m[1]&&v.id===m[2]},
 {title:/^ATGV · BR Number Ledger · ([a-f0-9]{64})$/,marker:'ATGV-BR-NUMBER-LEDGER-V1:',max:768*1024,valid:(v,m)=>v.schema===1&&v.projectScope===m[1]&&Array.isArray(v.reservations)&&Number.isSafeInteger(v.highWater)},
 {title:/^ATGV Ownership Registry \[([^\]]+)\]$/,marker:'ATGV_OWNERSHIP_V1:',max:768*1024,valid:v=>v.schema===1&&object(v.documents)},
 {title:/^ATGV Project Activities \[([^\]]+)\]$/,marker:'ATGV_PROJECT_ACTIVITY_V1:',max:180*1024,valid:(v,m)=>v.schema===1&&String(v.project).toLowerCase()===m[1].toLowerCase()&&object(v.records)&&Array.isArray(v.events)},
 {title:/^ATGV AI Memory \[([a-z][a-z0-9-]{0,48})\]$/,marker:'ATGV_AI_MEMORY_V1:',max:460000,valid:(v,m)=>v.schema===1&&v.projectId===m[1]&&object(v.jobs)&&object(v.manifest)},
 {title:/^ATGV Approved Jira DoD - .+ - ([a-f0-9]{10})$/,marker:'ATGV_APPROVED_JIRA_TEMPLATE_V1:',max:22500,pattern:/<pre data-atgv-approved-jira-template="1">\s*([A-Za-z0-9+/=]+)\s*<\/pre>/g,valid:(v,m)=>typeof v.projectId==='string'&&object(v.template)&&crypto.createHash('sha256').update(JSON.stringify(v.projectId)).digest('hex').slice(0,10)===m[1]},
 {title:/^ATGV Unified Diagnostic Log \[([A-Z][A-Z0-9_]{0,29})\]$/,marker:'ATGV_DEVELOPER_LOG_V1:',max:37500,valid:v=>v.schema===1&&object(v.sources)}
];
const escapeRegex=s=>s.replace(/[.*+?^$\{\}()|[\]\\]/g,'\\$&');
function specFor(title){return specs.find(s=>s.title.test(String(title||'')));}
function convertPage(page,spaceId){
 const spec=specFor(page?.title);
 if(!spec)return null;
 if(!/^\d+$/.test(String(page.id))||String(page.spaceId)!==String(spaceId)||page.status!=='current'||!Number.isSafeInteger(page.version?.number)||page.version.number<1||typeof page.body?.storage?.value!=='string')throw Error('Unverified page identity or revision.');
 const body=page.body.storage.value;
 const pattern=spec.pattern||new RegExp('<p(?:\\s[^>]*)?>\\s*'+escapeRegex(spec.marker)+'([A-Za-z0-9+/=]+)\\s*<\\/p>','g');
 const matches=[...body.matchAll(pattern)];
 const nextMarker=spec.marker.replace(/:$/,'')+'_JSON:';
 const validate=raw=>{
  const value=JSON.parse(raw);
  if(!object(value)||!spec.valid(value,spec.title.exec(page.title)))throw Error('Unrecognized record schema or project identity.');
 };
 if(body.includes('<pre')&&body.includes(nextMarker)){
  if(matches.length)throw Error('Mixed record formats; manual review required.');
  const raw=readJsonBlock(body,spec.marker,spec.max);validate(raw);return {status:'json',raw,spec};
 }
 if(matches.length!==1)throw Error('Missing or ambiguous legacy record; manual review required.');
 const encoded=matches[0][1];
 if(encoded.length>Math.ceil(spec.max/3)*4)throw Error('Legacy record exceeds safe size.');
 const bytes=Buffer.from(encoded,'base64');
 if(bytes.toString('base64')!==encoded||bytes.length>spec.max)throw Error('Invalid legacy record encoding.');
 const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);validate(raw);
 const match=matches[0];
 const bodyHtml=body.slice(0,match.index)+encodeJsonBlock(spec.marker,raw,spec.max)+body.slice(match.index+match[0].length);
 if(readJsonBlock(bodyHtml,spec.marker,spec.max)!==raw)throw Error('Migration round-trip verification failed.');
 return {status:'migrate',bodyHtml,raw,spec};
}

// Only known legacy records are converted. Normal parsing remains JSON-only.
// Callers supply the exact project/space identity and their normal schema validator.
async function recoverJsonPage({page,spaceId,pageId,title,readPage,updatePage,validatePage,check=async()=>{}}){
 const expectedId=String(pageId);
 const verifyIdentity=p=>{
  if(String(p?.id)!==expectedId||String(p.spaceId)!==String(spaceId)||p.title!==title||p.status!=='current'||!Number.isSafeInteger(p.version?.number)||p.version.number<1)
   throw Error('Unverified Confluence migration page identity or revision.');
 };
 try{validatePage(page);return page;}catch(error){
  if(error.code!=='ATGV_CONFLUENCE_JSON_MIGRATION_REQUIRED')throw error;
 }
 verifyIdentity(page);
 const plan=convertPage(page,spaceId);
 if(plan?.status!=='migrate')throw Error('Legacy Confluence record could not be safely converted.');
 // Validate the entire record with the caller's production schema before any write.
 validatePage({...page,body:{...page.body,storage:{...page.body.storage,value:plan.bodyHtml}}});
 await check();
 const current=await readPage(expectedId);
 verifyIdentity(current);
 if(current.version.number!==page.version.number||current.body?.storage?.value!==page.body.storage.value){
  // Another client may have already migrated it. Never overwrite a changed legacy page.
  validatePage(current);return current;
 }
 await check();
 try{
  await updatePage({pageId:expectedId,spaceId:String(spaceId),title,bodyHtml:plan.bodyHtml,version:page.version.number});
 }catch(error){
  if(!/HTTP (409|412)\b/.test(String(error?.message||''))&&![409,412].includes(error?.status))throw error;
  const latest=await readPage(expectedId);verifyIdentity(latest);validatePage(latest);return latest;
 }
 const verified=await readPage(expectedId);verifyIdentity(verified);
 if(verified.version.number!==page.version.number+1||readJsonBlock(verified.body?.storage?.value,plan.spec.marker,plan.spec.max)!==plan.raw)
  throw Error('Confluence JSON migration readback could not be verified. Refresh before editing.');
 validatePage(verified);
 return verified;
}
module.exports={specFor,convertPage,recoverJsonPage};
