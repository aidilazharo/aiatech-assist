'use strict';
// One-time admin migration, never imported by extension or workers.
// Dry-run unless --apply is explicitly supplied. Stop all writers first.
const {encodeJsonBlock,readJsonBlock}=require('../src/confluence-json-record');
const clients=require('../src/clients');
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
async function migrate({config,token,spaceId,apply=false,api=clients,log=console.log}){
 if(!/^\d+$/.test(String(spaceId))||!token)throw Error('An explicit numeric space ID and authorized token are required.');
 const site=api.baseConfluence(config),root=site+'/api/v2/spaces/'+spaceId+'/pages';
 const auth={token,basicEmail:String(config.get('jira.email')||'').trim()};
 let next=root+'?limit=100&status=current',seen=new Set(),ids=new Set(),pages=[];
 while(next){
  if(seen.has(next)||seen.size>=10000)throw Error('Incomplete or cyclic page listing; no changes made.');
  seen.add(next);const listing=await api.requestJson(next,auth);
  if(!Array.isArray(listing.results))throw Error('Incomplete page listing; no changes made.');
  for(const item of listing.results){
   if(!specFor(item.title))continue;
   const id=String(item.id);
   if(!/^\d+$/.test(id)||ids.has(id))throw Error('Invalid or duplicate page identity; no changes made.');
   ids.add(id);const page=await api.getConfluencePage(config,token,id);
   if(String(page.id)!==id||page.title!==item.title)throw Error('Page identity changed during scan; no changes made.');
   let plan;
   try{plan=convertPage(page,spaceId);}catch{throw Error('Preflight failed for page '+id+'; no changes made. Verify page identity, schema and record format.');}
   pages.push({page,plan});
  }
  const link=listing._links?.next;
  if(!link){next=null;continue;}
  const u=new URL(link,next);
  if(u.origin!==new URL(root).origin||u.pathname!==new URL(root).pathname)throw Error('Untrusted pagination link; no changes made.');
  next=u.toString();
 }
 const planned=pages.filter(x=>x.plan.status==='migrate');
 log(JSON.stringify({mode:apply?'apply':'dry-run',spaceId:String(spaceId),managed:pages.length,alreadyJson:pages.length-planned.length,toMigrate:planned.length}));
 if(!apply)return {migrated:0,planned:planned.length};
 let migrated=0;
 for(const {page,plan} of planned){
  const current=await api.getConfluencePage(config,token,page.id);
  if(String(current.id)!==String(page.id)||current.version?.number!==page.version.number||current.title!==page.title||String(current.spaceId)!==String(spaceId)||current.status!=='current'||current.body?.storage?.value!==page.body.storage.value)throw Error('Page '+page.id+' changed after preflight; stop writers and rerun. Completed pages remain converted.');
  await api.writeConfluence(config,token,{pageId:String(page.id),spaceId:String(spaceId),title:page.title,bodyHtml:plan.bodyHtml,version:page.version.number});
  const verified=await api.getConfluencePage(config,token,page.id);
  if(String(verified.id)!==String(page.id)||verified.title!==page.title||String(verified.spaceId)!==String(spaceId)||verified.version?.number!==page.version.number+1||verified.status!=='current'||readJsonBlock(verified.body?.storage?.value,plan.spec.marker,plan.spec.max)!==plan.raw)throw Error('Post-write verification failed for page '+page.id+'; inspect page history before retrying.');
  migrated++;log(JSON.stringify({pageId:String(page.id),status:'verified-json'}));
 }
 log(JSON.stringify({migrated,remaining:0}));return {migrated,planned:planned.length};
}
async function main(){
 const args=process.argv.slice(2);
 if(args.some(a=>a!=='--apply')||args.length>1)throw Error('Usage: node scripts/migrate-confluence-json.js [--apply]');
 const url=new URL(process.env.ATGV_CONFLUENCE_URL||'');
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!['/','/wiki','/wiki/'].includes(url.pathname))throw Error('Use an explicit HTTPS Confluence site URL.');
 const spaceId=process.env.ATGV_CONFLUENCE_SPACE_ID;
 const values={'jira.baseUrl':url.origin,'confluence.baseUrl':url.origin+'/wiki','jira.email':process.env.ATGV_ATLASSIAN_EMAIL||''};
 const config={get:key=>values[key]||''};
 await migrate({config,token:process.env.ATGV_ATLASSIAN_TOKEN,spaceId,apply:args.includes('--apply')});
}
if(require.main===module)main().catch(error=>{console.error('Migration stopped:',error.status?'HTTP '+error.status:'See dry-run and verify configuration, page history, and permissions.');process.exitCode=1;});
module.exports={convertPage,migrate};
