'use strict';
// Group immutable completed-cycle snapshots by stable Business Requirement ID.
// This is a presentation-only index: no approvals, source files or Jira mappings are modified.
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.ATGVCompletedBRHistory=api;
})(typeof window!=='undefined'?window:globalThis,function(){
 // One definition shared by the BA dashboard and the detailed BR filter.
 function discoveryStatus({unsaved=false,saved=false,filled=0,total=12}={}){
  return unsaved?'Unsaved changes':saved?'Saved · Ready':filled===0?'Not started':filled<total?`${filled} of ${total} answered`:'Answers complete · Save to continue';
 }
 function requiresAttention(br){return !!br&&(br.status!=='approved'||!!(br.needsRefresh||br.externalReviewRequired||br.roleReviewRequired||br.dependencyReviewRequired));}
 function currentlyApproved(br){return !!br&&br.status==='approved'&&!requiresAttention(br);}
 // Merge historical identities that fell out of the bounded 50-cycle snapshots.
 // Older records are presentation-only; no approval or Jira data is changed.
 function recover(records,register){
  const result=Array.isArray(records)?[...records]:[];
  const covered=new Set(result.flatMap(cycle=>(cycle.requirements||[]).map(br=>`${br.id}@${Number(br.approvedRevision||0)}`)));
  const hasId=new Set(result.flatMap(cycle=>(cycle.requirements||[]).map(br=>String(br.id||''))));
  const index=Array.isArray(register?.completedIndex)?register.completedIndex:[];
  const recovered=[];
  for(const row of index){
   if(!row?.id||covered.has(`${row.id}@${Number(row.approvedRevision||0)}`))continue;
   const canonical=(register.brs||[]).find(br=>br.id===row.id&&Number(br.approvedRevision||0)===Number(row.approvedRevision||0));
   recovered.push({...row,approvedContent:canonical?.approvedContent||null});
   covered.add(`${row.id}@${Number(row.approvedRevision||0)}`);hasId.add(row.id);
  }
  for(const br of register?.brs||[]){
   if(!br?.approvedContent||hasId.has(br.id))continue;
   // Legacy records without a full snapshot are still durable approved evidence.
   // Do not claim an unpublished draft was published to Jira.
   if(!br.archivedFromRestart&&!register?.synced?.[br.id]?.key)continue;
   const linked=Object.entries(register.synced||{}).filter(([path])=>path===br.id||path.startsWith(br.id+'/'));
   recovered.push({id:br.id,title:br.approvedContent.title||br.title||br.id,
    approvedRevision:br.approvedRevision||br.revisionNumber||1,sourceName:br.source?.name||'',approvedContent:br.approvedContent,
    jiraKey:register.synced?.[br.id]?.key||'',jiraIssues:linked.map(([path,issue])=>({path,key:issue.key,kind:issue.kind||'',title:issue.title||''})).filter(item=>item.key)});
   hasId.add(br.id);
  }
  if(recovered.length)result.push({id:'recovered-history',completedAt:'',isRecovered:true,requirements:recovered,sources:[],relatedDocuments:{},discoveryAnswers:{}});
  return result;
 }
 function titleFor(br){
  const id=String(br?.id||'').trim();
  let title=String(br?.title||br?.approvedContent?.title||'Business Requirement').trim();
  // Some historical records already include the BR ID in the stored title.
  if(id&&title.toUpperCase().startsWith(id.toUpperCase())){
   const remaining=title.slice(id.length);
   if(/^\s*[:·–—-]\s*/.test(remaining))title=remaining.replace(/^\s*[:·–—-]\s*/,'').trim()||'Business Requirement';
  }
  return id?id+' · '+title:title;
 }
 function group(records){
  const result=[],byId=new Map();
  for(const [cycleIndex,cycle] of (Array.isArray(records)?records:[]).entries()){
   for(const [index,br] of (Array.isArray(cycle?.requirements)?cycle.requirements:[]).entries()){
    if(!br)continue;
    const id=String(br.id||'').trim();
    // Missing IDs must never be silently merged with another historical requirement.
    const key=id||`missing:${cycleIndex}:${index}`;
    if(!byId.has(key)){
     const item={id,title:titleFor(br),snapshots:[]};
     byId.set(key,item);result.push(item);
    }
    const item=byId.get(key);
    item.snapshots.push({br,cycle});
   }
  }
  return result;
 }
 // Reconstruct the logical ATGV publication hierarchy from immutable node paths.
 // Native Jira parenting may differ (notably Feature/Story/Task in Jira Free).
 // Orphaned, legacy and duplicate entries must never be silently discarded.
 function jiraTree(br){
  const source=Array.isArray(br?.jiraIssues)?br.jiraIssues:[];
  const entries=source.filter(item=>item&&String(item.key||'').trim());
  if(!entries.length&&String(br?.jiraKey||'').trim())entries.push({key:br.jiraKey,kind:'Epic',title:br.title||'',path:br.id||''});
  const nodes=[],seenKeys=new Set(),paths=new Map();
  for(const entry of entries){
   const key=String(entry.key).trim();
   if(seenKeys.has(key))continue;
   seenKeys.add(key);
   const path=String(entry.path||'').trim();
   const node={key,kind:String(entry.kind||'Issue'),title:String(entry.title||''),path,children:[],descendants:0};
   nodes.push(node);
   if(path&&!paths.has(path))paths.set(path,node);
  }
  const roots=[];
  for(const node of nodes){
   const parts=node.path.split('/');let parent=null;
   while(parts.length>1&&!parent){parts.pop();const candidate=paths.get(parts.join('/'));if(candidate&&candidate!==node)parent=candidate;}
   if(parent)parent.children.push(node);else roots.push(node);
  }
  const countDescendants=node=>{
   node.descendants=node.children.reduce((total,child)=>total+1+countDescendants(child),0);
   node.searchText=[node.key,node.kind,node.title,...node.children.map(child=>child.searchText)].join(' ');
   return node.descendants;
  };
  roots.forEach(countDescendants);
  return {roots,count:nodes.length};
 }
 // Latest snapshot determines the original source grouping; older revisions
 // stay accessible in the existing requirement details. Never infer a
 // document uploader from a Jira Creator or a current BR owner.
 function byDocument(groups,refs,issues,owners=[]){
  const result=new Map(),byKey=new Map((issues||[]).map(i=>[i.key,i]));
  const ownerById=new Map((owners||[]).map(i=>[i.documentId,i]));
  const localRefs=new Map((refs||[]).filter(r=>r.kind==='local').map(r=>[r.scopeId,r]));
  const clean=x=>typeof x==='string'?x.trim():'';
  const unique=values=>[...new Set(values.map(clean).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
  function syncedSource(epic){
   const meta=epic?.sourceDocument,name=clean(meta?.name);
   if(!name)return null;
   const digests=Array.isArray(meta.digests)?meta.digests.filter(d=>/^[a-f0-9]{64}$/i.test(d)).sort():[];
   return {name,key:digests.length?'digest:'+JSON.stringify(digests):'jira-source:'+epic.key,uploaders:unique(Array.isArray(meta.uploaders)?meta.uploaders:[]),uploaderUnknown:meta.uploaderUnknown!==false};
  }
  function append(key,title,uploaders,entry){
   if(!result.has(key))result.set(key,{key,title,uploaders:[],owners:[],entries:[],uploaderUnknown:false,ownerUnknown:false});
   const row=result.get(key);
   row.uploaders=unique([...row.uploaders,...uploaders]);row.owners=unique([...row.owners,entry.owner]);
   row.uploaderUnknown ||= entry.uploaderUnknown;row.ownerUnknown ||= !entry.owner;
   row.entries.push(entry);
  }
  for(const [index,g] of (groups||[]).entries()){
   const snapshot=g.snapshots?.[0];if(!snapshot)continue;
   const {br,cycle}=snapshot;
   const ref=localRefs.get(g.id||'local-index:'+index);if(!ref)continue;
   const name=clean(br.sourceName);
   const names=name?name.split(' + ').map(clean).filter(Boolean):[];
   const available=Array.isArray(cycle.sources)?cycle.sources:[];
   // Exact original filenames only. Ambiguous same-name sources are not
   // assigned an arbitrary uploader. Use the complete name if no match.
   const matched=names.map(n=>available.filter(s=>clean(s.name)===n));
   const exact=names.length>0&&matched.every(m=>m.length===1);
   const sources=exact?matched.map(m=>m[0]):[];
   const title=exact?sources.map(s=>clean(s.name)).join(' + '):name||'Original document unavailable';
   const key=exact&&sources.every(s=>clean(s.digest))?'digest:'+JSON.stringify(sources.map(s=>clean(s.digest)).sort()):
    name?'snapshot:'+JSON.stringify([cycle.id||'unknown',name]):'unknown';
   const epic=byKey.get(ref.rootKey),local=ownerById.get('ba-br-'+g.id);
   const owner=clean(epic?.reporter)||clean(local?.ownerName)||'';
   const uploaders=unique(sources.map(s=>s.uploadedBy).filter(v=>clean(v).toLowerCase()!=='unknown'));
   const synced=syncedSource(epic);
   const useSynced=!!synced&&(!name||(!exact&&synced.name===name));
   append(useSynced?synced.key:key,useSynced?synced.name:title,useSynced?synced.uploaders:uploaders,{ref,title:g.title,revision:Number(br.approvedRevision||1),owner,
    uploaderUnknown:useSynced?synced.uploaderUnknown:!exact||sources.some(s=>!clean(s.uploadedBy)||clean(s.uploadedBy).toLowerCase()==='unknown')});
  }
  for(const ref of (refs||[]).filter(r=>r.kind==='jira')){
   const epic=byKey.get(ref.rootKey);
   const synced=syncedSource(epic);
   append(synced?.key||'unknown',synced?.name||'Original document unavailable',synced?.uploaders||[],{ref,title:ref.title,revision:0,owner:clean(epic?.reporter),uploaderUnknown:synced?synced.uploaderUnknown:true});
  }
  return [...result.values()].sort((a,b)=>Number(a.key==='unknown')-Number(b.key==='unknown')||a.title.localeCompare(b.title)||a.key.localeCompare(b.key));
 }
 const unknownDocument='Original document unavailable';
 function documentName(br,root){
  const clean=v=>typeof v==='string'?v.trim():'';
  return clean(root?.sourceDocument?.name)||(!root?.duplicate&&(clean(br?.sourceName)||clean(br?.source?.name)||clean(br?.approval?.sourceName)))||unknownDocument;
 }
 function referenceDocument(ref,byKey){return documentName(ref,byKey.get(ref.rootKey));}
 function appendDocumentOptions(document,select,entries){
  const groups=new Map();
  for(const {option,name} of entries){
   const label=typeof name==='string'&&name.trim()?name.trim():unknownDocument;
   if(!groups.has(label))groups.set(label,[]);
   groups.get(label).push(option);
  }
  for(const label of [...groups.keys()].sort((a,b)=>Number(a===unknownDocument)-Number(b===unknownDocument)||a.localeCompare(b,undefined,{numeric:true}))){
   const group=document.createElement('optgroup');group.label=label;group.append(...groups.get(label));select.append(group);
  }
 }
 function appendDocumentHeading(document,list,option,previous){
  const group=option.parentElement;
  if(group?.tagName!=='OPTGROUP'||group===previous)return previous;
  const heading=document.createElement('div');heading.textContent=group.label;heading.className='muted atgv-br-document-heading';
  Object.assign(heading.style,{padding:'7px 8px 4px',fontWeight:'bold',overflowWrap:'anywhere',borderTop:'1px solid var(--vscode-dropdown-border, #555)'});
  list.append(heading);return group;
 }
 function statusElement(document,state){
  if(!state)return null;
  const node=document.createElement('span');node.textContent=state;node.className='atgv-br-option-status';
  const colors={'Ready':'#2196f3','In Progress':'#e5a339','Completed':'#22a06b','Error':'#ef6464','Blocked':'var(--vscode-descriptionForeground)'};
  Object.assign(node.style,{color:colors[state]||'var(--vscode-descriptionForeground)',fontSize:'11px',marginLeft:'auto',whiteSpace:'nowrap',flexShrink:'0',textAlign:'right'});
  return node;
 }
 function roleStatus(states,available,incomplete=false){
  if(incomplete||!states.length)return 'Blocked';
  if(states.every(state=>state==='Completed'))return 'Completed';
  if(states.includes('In Progress')||states.includes('Completed'))return 'In Progress';
  return available?'Ready':'Blocked';
 }
 return {group,titleFor,jiraTree,recover,requiresAttention,currentlyApproved,discoveryStatus,byDocument,documentName,referenceDocument,appendDocumentOptions,appendDocumentHeading,statusElement,roleStatus,unknownDocument};
});
