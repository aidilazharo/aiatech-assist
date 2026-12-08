'use strict';
// Read-only reconciliation. A similar title is a candidate, never permission
// to mutate a Jira issue, retire a requirement, or adopt a foreign marker.
const crypto=require('node:crypto');
function revisionLink(state){
 const history=Array.isArray(state?.history)?state.history:[];
 const links=history.filter(e=>e?.action==='create-source-revision');
 const link=state?.revisionOf||links[0];
 if(!link)return null;
 if(typeof link.priorId!=='string'||!/^BR-DRAFT-[a-f0-9-]{36}$/i.test(link.priorId)||!/^\d+$/.test(String(link.priorPageId))||!Number.isSafeInteger(link.priorRevision)||link.priorRevision<1||!/^[a-f0-9]{64}$/.test(String(link.priorChecksum)))throw Error('Invalid source revision lineage; reconciliation is required.');
 return {priorId:link.priorId,priorPageId:String(link.priorPageId),priorRevision:link.priorRevision,priorChecksum:link.priorChecksum};
}
function requiresReconciliation(state){return !!revisionLink(state);}
function assertCreateAllowed(state){if(requiresReconciliation(state))throw Error('Linked source revision requires BR/Jira reconciliation. Creating another BR set is blocked.');}
const normalized=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).filter(k=>k!=='id').sort().map(k=>[k,canonical(v[k])])):v;
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
function roots(state){
 const j=state.publicationJournal;
 return (state.requirements||[]).map(r=>{
  const assignment=j?.assignments?.find(a=>a.root===r.id),entry=j?.items?.find(i=>i.path===r.id&&i.status==='confirmed');
  return {id:r.id,brId:assignment?.brId||'',key:entry?.key||'',title:r.title,hash:hash(r),normalized:normalized(r.title),children:(j?.items||[]).filter(i=>i.path.startsWith(r.id+'/')&&i.status==='confirmed').map(i=>({key:i.key,path:i.path,marker:i.marker}))};
 });
}
function compare(original,revised){
 if(!original||!revised||original.state.projectId!==revised.state.projectId||original.state.id===revised.state.id)throw Error('Choose distinct BR records from the same project.');
 const link=revisionLink(revised.state);
 if(!link||link.priorId!==original.state.id||link.priorPageId!==String(original.pageId)||link.priorChecksum!==original.state.source?.checksum)throw Error('Original source identity cannot be verified. No reconciliation performed.');
 const old=roots(original.state),next=roots(revised.state),used=new Set(),pairs=[];
 // Match content only when unique in both versions; otherwise present ambiguity.
 for(const row of next){
  const exact=old.filter(x=>x.hash===row.hash),sameNew=next.filter(x=>x.hash===row.hash);
  if(exact.length===1&&sameNew.length===1){pairs.push({kind:'unchanged',original:exact[0],revised:row});used.add(exact[0].id);}
 }
 for(const row of next.filter(x=>!pairs.some(p=>p.revised.id===x.id))){
  const candidates=old.filter(x=>!used.has(x.id)&&x.normalized&&x.normalized===row.normalized);
  const sameNew=next.filter(x=>x.normalized===row.normalized);
  if(candidates.length===1&&sameNew.length===1){pairs.push({kind:'possible-update',original:candidates[0],revised:row});used.add(candidates[0].id);}
  else pairs.push({kind:'unmatched',revised:row,candidates:candidates.map(x=>x.brId||x.id)});
 }
 return {original:original.state.source?.name,revised:revised.state.source?.name,pairs,unmatchedOriginal:old.filter(x=>!used.has(x.id))};
}
function markdown(report){
 const label=r=>r?(r.brId||r.id)+' | '+(r.key||'no Jira key')+' | '+String(r.title||''):'—';
 const lines=['# BR revision reconciliation preview','',report.original+' → '+report.revised,'','Read-only comparison. Confirm requirement meaning and live Jira hierarchy, status, assignee, links and work history before making changes. No Jira records have been modified.',''];
 for(const pair of report.pairs){
  lines.push('## '+(pair.kind==='unchanged'?'Exact content match — retain original identity':pair.kind==='possible-update'?'Same title — review changes before updating original':'Unmatched — review for rename, split, merge or new scope'),'- Original: '+label(pair.original),'- Revised: '+label(pair.revised));
  if(pair.original)lines.push('- Original confirmed child keys: '+(pair.original.children.map(c=>c.key).join(', ')||'none'));
  if(pair.revised.key)lines.push('- Revised confirmed child keys: '+(pair.revised.children.map(c=>c.key).join(', ')||'none'));
  if(pair.candidates?.length)lines.push('- Ambiguous candidates: '+pair.candidates.join(', '));
  lines.push('');
 }
 lines.push('## Original requirements without a matched revision',...report.unmatchedOriginal.map(r=>'- '+label(r)),'','Do not delete or close any issue solely from this report. Review unmatched requirements, retain original keys where appropriate, move or link unique work, and explicitly retire confirmed duplicates only after preserving their history.');
 return lines.join('\n');
}
module.exports={revisionLink,requiresReconciliation,assertCreateAllowed,compare,markdown};
