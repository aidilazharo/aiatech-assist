'use strict';
// Shared numeric BR reservation foundation. All publishers must use the same
// canonical Confluence page before numeric reservations can authorize writes.
// Legacy approved numbers may be reserved without silently renumbering them.
const crypto=require('node:crypto');
const numeric=v=>typeof v==='string'&&/^[1-9][0-9]*$/.test(v);
const rootPattern=/^BR-DRAFT-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/R-[0-9]{3,}$/i;
const legacyPattern=/^LEGACY-[a-f0-9]{24}$/;
const validRoot=root=>typeof root==='string'&&(rootPattern.test(root)||legacyPattern.test(root));
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const sequence=v=>Number.isSafeInteger(v)&&v>=0;
const MAX=10000,MARKER='ATGV-BR-NUMBER-LEDGER-V1:';
function scope(jiraSite,jiraProjectId){
 const url=new URL(jiraSite);
 if(url.protocol!=='https:'||url.username||url.password||!numeric(jiraProjectId))throw Error('Invalid numeric Jira project scope.');
 return hash([url.origin.toLowerCase(),jiraProjectId]);
}
function titleFor(projectScope){
 if(!/^[a-f0-9]{64}$/.test(projectScope))throw Error('Invalid shared project scope.');
 return 'ATGV · BR Number Ledger · '+projectScope;
}
function blank(projectScope,verifiedFloor){
 titleFor(projectScope);
 if(!sequence(verifiedFloor))throw Error('Verified legacy sequence floor is required.');
 return {schema:1,projectScope,highWater:verifiedFloor,reservations:[]};
}
function validate(state,projectScope){
 titleFor(projectScope);
 if(!state||state.schema!==1||state.projectScope!==projectScope||!sequence(state.highWater)||
  !Array.isArray(state.reservations)||state.reservations.length>MAX)throw Error('Invalid shared BR number ledger.');
 const roots=new Set(),numbers=new Set();
 for(const r of state.reservations){
  if(!r||!validRoot(r.root)||!sequence(r.number)||r.number<1||r.number>state.highWater||
   roots.has(r.root)||numbers.has(r.number)||typeof r.actor!=='string'||!r.actor||
   typeof r.at!=='string'||!Number.isFinite(Date.parse(r.at)))throw Error('Invalid or duplicate BR reservation.');
  roots.add(r.root);numbers.add(r.number);
 }
 return state;
}
const brId=n=>'BR-'+String(n).padStart(3,'0');
function allocate(state,{projectScope,roots,actor,verifiedFloor,at=new Date().toISOString()}){
 validate(state,projectScope);
 if(!Array.isArray(roots)||!roots.length||roots.length>100||roots.some(r=>typeof r!=='string'||!rootPattern.test(r))||
  new Set(roots).size!==roots.length||typeof actor!=='string'||!actor||!sequence(verifiedFloor)||
  typeof at!=='string'||!Number.isFinite(Date.parse(at)))throw Error('Invalid BR reservation request.');
 const next=structuredClone(state);next.highWater=Math.max(next.highWater,verifiedFloor);
 const byRoot=new Map(next.reservations.map(r=>[r.root,r]));
 for(const root of roots){
  if(byRoot.has(root))continue; // immutable reservation; never recycle or renumber
  if(next.reservations.length>=MAX||!Number.isSafeInteger(next.highWater+1))throw Error('Shared BR number ledger capacity exhausted.');
  const record={root,number:++next.highWater,actor,at};
  next.reservations.push(record);byRoot.set(root,record);
 }
 validate(next,projectScope);
 return {state:next,assignments:roots.map(root=>({root,brId:brId(byRoot.get(root).number)}))};
}
function encode(state){
 validate(state,state.projectScope);
 const raw=JSON.stringify(state);
 if(Buffer.byteLength(raw)>768*1024)throw Error('Shared BR number ledger exceeds safe page size.');
 return '<p>ATGV shared BR number reservations. Do not edit or reset.</p><p>'+MARKER+Buffer.from(raw).toString('base64')+'</p>';
}
function decode(page,{projectScope,spaceId,pageId}){
 if(!numeric(String(pageId))||!numeric(String(spaceId))||String(page?.id)!==String(pageId)||
  String(page?.spaceId)!==String(spaceId)||page.status!=='current'||page.title!==titleFor(projectScope)||
  !Number.isSafeInteger(page.version?.number)||page.version.number<1)throw Error('Unverified canonical BR number ledger page.');
 const matches=[...String(page.body?.storage?.value||'').matchAll(/ATGV-BR-NUMBER-LEDGER-V1:([A-Za-z0-9+/=]+)/g)];
 if(matches.length!==1||matches[0][1].length>1100000)throw Error('Invalid shared BR number ledger marker.');
 const raw=Buffer.from(matches[0][1],'base64');
 if(raw.length>768*1024)throw Error('Shared BR number ledger exceeds safe page size.');
 return {revision:page.version.number,state:validate(JSON.parse(raw.toString('utf8')),projectScope)};
}
// readPage/updatePage must use canonical, administrator-provisioned page and
// Confluence compare-and-swap revision. Never automatically create a ledger,
// assume an empty search is a lock, or retry an ambiguous write blindly.
async function reserve({projectScope,spaceId,pageId,readPage,updatePage,identity,actor,roots,verifiedFloor}){
 const locator={projectScope,spaceId,pageId};
 const check=async()=>{const me=await identity();if(me?.me!==actor||me.scope!=='jira-confluence'||me.cached||me.offline)throw Error('Verified BA account changed.');};
 await check();const current=decode(await readPage(pageId),locator);await check();
 const next=allocate(current.state,{projectScope,roots,actor,verifiedFloor});
 if(JSON.stringify(next.state)===JSON.stringify(current.state))return next.assignments;
 await check();
 // A conflict or network error is deliberately propagated; caller may reread
 // the canonical ledger and explicitly retry with the same immutable roots.
 await updatePage({pageId:String(pageId),title:titleFor(projectScope),bodyHtml:encode(next.state),version:current.revision});
 await check();const saved=decode(await readPage(pageId),locator);await check();
 if(saved.revision<=current.revision||saved.state.highWater<next.state.highWater||
  next.state.reservations.some(r=>!saved.state.reservations.some(x=>x.root===r.root&&x.number===r.number&&x.actor===r.actor&&x.at===r.at)))
  throw Error('Shared BR number reservation could not be verified. Do not publish.');
 return next.assignments;
}
// Read-only discovery of the canonical ledger in the configured space.
// Missing/duplicate pages are blockers, never implicit permission to initialize.
async function inspect({projectScope,spaceId,listPages,readPage,check=()=>{},allowMissing=false}){
 check();const pages=await listPages(String(spaceId));check();
 if(!Array.isArray(pages))throw Error('Invalid Confluence page inventory.');
 const matches=pages.filter(page=>page.title===titleFor(projectScope));
 if(!matches.length&&allowMissing)return null;
 if(matches.length!==1)throw Error(matches.length?'Multiple shared BR number ledgers found.':'Shared BR number ledger not provisioned in this space.');
 const pageId=String(matches[0].id||'');
 const record=decode(await readPage(pageId),{projectScope,spaceId,pageId});check();
 return {pageId,...record};
}
function assignmentsFor(state,roots){
 validate(state,state.projectScope);
 if(!Array.isArray(roots)||!roots.length||new Set(roots).size!==roots.length)throw Error('Invalid reservation lookup.');
 const byRoot=new Map(state.reservations.map(r=>[r.root,r]));
 return roots.map(root=>{
  const record=byRoot.get(root);
  if(!record)throw Error('No verified shared BR number reserved for '+root);
  return {root,brId:brId(record.number)};
 });
}
// Preserve approved legacy numbers; never reuse a reserved number or
// backfill below the verified high-water mark.
function claimLegacy(state,{projectScope,claims,actor,at=new Date().toISOString()}){
 validate(state,projectScope);
 if(!Array.isArray(claims)||!claims.length||claims.length>100||typeof actor!=='string'||!actor||
  typeof at!=='string'||!Number.isFinite(Date.parse(at))||
  claims.some(c=>!c||!legacyPattern.test(c.root)||!sequence(c.number)||c.number<1)||
  new Set(claims.map(c=>c.root)).size!==claims.length||new Set(claims.map(c=>c.number)).size!==claims.length)
  throw Error('Invalid legacy BR number reservation request.');
 const next=structuredClone(state);
 const byRoot=new Map(next.reservations.map(r=>[r.root,r])),byNumber=new Map(next.reservations.map(r=>[r.number,r]));
 for(const c of [...claims].sort((a,b)=>a.number-b.number)){
  const prior=byRoot.get(c.root);
  if(prior){if(prior.number!==c.number)throw Error('Legacy BR identity already reserved with a different number.');continue;}
  if(byNumber.has(c.number)||c.number<=state.highWater)
   throw Error(brId(c.number)+' is reserved or below the shared numbering floor. Refresh BR numbering before approving a new Jira plan.');
  if(next.reservations.length>=MAX)throw Error('Shared BR number ledger capacity exhausted.');
  const record={root:c.root,number:c.number,actor,at};
  next.reservations.push(record);byRoot.set(c.root,record);byNumber.set(c.number,record);
  next.highWater=Math.max(next.highWater,c.number);
 }
 return validate(next,projectScope);
}
async function reserveLegacy({projectScope,spaceId,pageId,readPage,updatePage,identity,actor,claims}){
 const locator={projectScope,spaceId,pageId};
 const check=async()=>{const me=await identity();if(me?.me!==actor||me.scope!=='jira-confluence'||me.cached||me.offline)throw Error('Verified BA account changed.');};
 await check();const current=decode(await readPage(pageId),locator);await check();
 const next=claimLegacy(current.state,{projectScope,claims,actor});
 if(JSON.stringify(next)!==JSON.stringify(current.state)){
  await check();await updatePage({pageId:String(pageId),title:titleFor(projectScope),bodyHtml:encode(next),version:current.revision});
  await check();const saved=decode(await readPage(pageId),locator);await check();
  if(saved.revision<=current.revision||saved.state.highWater<next.highWater||
   next.reservations.some(r=>!saved.state.reservations.some(x=>x.root===r.root&&x.number===r.number&&x.actor===r.actor&&x.at===r.at)))
   throw Error('Legacy BR number reservation not verified. Do not publish.');
 }
 return claims.map(c=>({root:c.root,brId:brId(c.number)}));
}
module.exports={scope,titleFor,blank,validate,allocate,encode,decode,reserve,inspect,assignmentsFor,claimLegacy,reserveLegacy};
