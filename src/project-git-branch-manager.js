'use strict';
// Project-scoped GitHub ref provisioning; deliberately independent of AI and local checkout.
const SHA=/^[0-9a-f]{40}$/i,BR=/^BR-\d{1,6}$/;
function validSha(value){if(!SHA.test(String(value||'')))throw Error('Invalid Git commit identity.');return value;}
function branchName(value){if(typeof value!=='string'||!value||value.startsWith('/')||value.endsWith('/')||value.includes('..')||value.includes('@{')||/[~^:?*\[\]\\\x00-\x20\x7f]/.test(value)||value.split('/').some(x=>!x||x.startsWith('.')||x.endsWith('.')||x.endsWith('.lock')))throw Error('Invalid Git branch name.');return value;}
function createManager({api,owner,name,check=()=>{}}){
 const call=async(...args)=>{check();const result=await api(...args);check();return result;};
 let repository;
 async function verify(){
  const data=await call('');
  if(String(data?.full_name||'').toLowerCase()!==(owner+'/'+name).toLowerCase()||data.archived||data.disabled||data.permissions?.pull!==true)throw Error('Configured GitHub repository identity or read permission could not be verified.');
  repository=data;return data;
 }
 async function read(branch){
  branchName(branch);const ref='refs/heads/'+branch;
  const rows=await call('/git/matching-refs/heads/'+branch.split('/').map(encodeURIComponent).join('/'));
  if(!Array.isArray(rows))throw Error('GitHub branch inventory could not be verified.');
  const matches=rows.filter(x=>x.ref===ref);
  if(matches.length>1)throw Error('Ambiguous GitHub branch identity.');
  if(!matches.length)return '';
  if(matches[0].object?.type!=='commit')throw Error('GitHub branch does not reference a commit.');
  return validSha(matches[0].object.sha);
 }
 async function ensure(branch,base){
  const existing=await read(branch);if(existing)return {branch,sha:existing,created:false};
  if(repository?.permissions?.push!==true)throw Error('GitHub write permission is required to create '+branch+'.');
  const sha=validSha(base);
  try{await call('/git/refs','POST',{ref:'refs/heads/'+branch,sha});}
  catch(error){check();const concurrent=await read(branch);if(concurrent)return {branch,sha:concurrent,created:false};throw Error('Could not create '+branch+'. Check GitHub write permission and branch rules.');}
  const actual=await read(branch);if(!actual)throw Error('GitHub branch creation could not be verified: '+branch);
  return {branch,sha:actual,created:true};
 }
 async function development(){
  const data=repository||await verify();const existing=await read('development');
  if(existing)return {branch:'development',sha:existing,created:false};
  const initial=await read(branchName(data.default_branch));
  if(!initial)throw Error('Project Git repository has no default-branch commit. Initialize it before provisioning branches.');
  return ensure('development',initial);
 }
 async function br(id){
  if(!BR.test(String(id||'')))throw Error('Invalid Business Requirement branch.');
  const dev=await development();return ensure(id,dev.sha);
 }
 async function readDesign(id,commit){
  if(!BR.test(id))throw Error('Invalid Business Requirement branch.');
  const revision=validSha(commit||await read(id));
  const path='design/'+id+'/handoff.json';
  let file;
  try{file=await call('/contents/'+path+'?ref='+revision);}
  catch(error){if(error.status===404)return null;throw error;}
  if(file?.type!=='file'||file.path!==path||file.encoding!=='base64'||typeof file.content!=='string'||file.size>512*1024)throw Error('Invalid Git design artifact.');
  const bytes=Buffer.from(file.content,'base64');
  if(bytes.length>512*1024)throw Error('Git design artifact exceeds size limit.');
  return {revision,value:JSON.parse(bytes.toString('utf8'))};
 }
 async function publishDesign(id,value){
  if(!BR.test(id)||value?.schema!==1||value.brId!==id||value.status!=='approved')throw Error('Invalid approved Git design.');
  const text=JSON.stringify(value,null,2)+'\n';
  if(Buffer.byteLength(text)>512*1024||/-----BEGIN [^-]*PRIVATE KEY-----|(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{20,}|(?:sk-[A-Za-z0-9_-]{25,})/i.test(text))throw Error('Design artifact exceeds limit or contains potential credentials; no Git changes.');
  const branch=await br(id);let head=branch.sha;
  // Early BA-provisioned branches may predate SA approval. Advance only a
  // provably behind, untouched branch; never move a branch backwards.
  const developmentHead=(await development()).sha;
  if(head!==developmentHead){
   const parent=await call('/git/commits/'+head);
   if(parent.sha!==head)throw Error('BR source commit could not be verified.');
   if(!/^ATGV-BR: /m.test(String(parent.message||''))){
    const comparison=await call('/compare/'+head+'...'+developmentHead);
    if(comparison?.status==='ahead'&&comparison.behind_by===0&&comparison.merge_base_commit?.sha===head){
     if(repository?.permissions?.push!==true)throw Error('GitHub write permission is required to synchronize BR baseline.');
     if(await read(id)===head){
      try{await call('/git/refs/heads/'+id,'PATCH',{sha:developmentHead,force:false});}
      catch(error){if(await read(id)===head)throw error;}
     }
     head=await read(id);
     if(!head)throw Error('BR branch disappeared during baseline synchronization.');
    }
   }
  }
  const original=await readDesign(id,head);
  if(original&&JSON.stringify(original.value)===JSON.stringify(value))return {branch:id,sha:head,created:false};
  const same=(a,b)=>JSON.stringify(a?.value??null)===JSON.stringify(b?.value??null);
  // A new developer commit is not a conflicting design edit. Rebuild on its
  // latest tree; if a concurrent designer changed the handoff, keep that version.
  for(let attempt=0;attempt<4;attempt++){
  const latest=await read(id);
  if(!latest)throw Error('BR branch disappeared during design publication.');
  const current=await readDesign(id,latest);
  if(current&&JSON.stringify(current.value)===JSON.stringify(value))return {branch:id,sha:latest,created:false};
  if(!same(original,current))throw Error('A newer design was published on the BR branch. Latest remote design retained; reload it before publishing another revision.');
  head=latest;
  if(repository?.permissions?.push!==true)throw Error('GitHub write permission is required to publish approved design.');
  const parent=await call('/git/commits/'+head);
  if(parent.sha!==head||!parent.tree?.sha)throw Error('BR source commit could not be verified.');
  // Explicit design publication may replace the handoff; preserve all existing branch commits.
  const tree=await call('/git/trees','POST',{base_tree:validSha(parent.tree.sha),tree:[{path:'design/'+id+'/handoff.json',mode:'100644',type:'blob',content:text}]});
  const commit=await call('/git/commits','POST',{message:id+': approved UI/UX design',tree:validSha(tree.sha),parents:[head]});
  const sha=validSha(commit.sha);
  if(await read(id)!==head)continue;
  try{await call('/git/refs/heads/'+id,'PATCH',{sha,force:false});}
  catch(error){if(await read(id)!==head)continue;throw error;}
  const actual=await read(id),saved=actual?await readDesign(id,actual):null;
  if(saved&&JSON.stringify(saved.value)===JSON.stringify(value))return {branch:id,sha:actual,created:true};
  if(actual!==sha)throw Error('Newer remote design retained after concurrent publication; refresh the BR.');
  throw Error('Git design publication could not be verified; refresh the BR.');
  }
  throw Error('BR branch kept changing during design publication; retry. All remote commits preserved.');
 }
 // Completion evidence is the exact approved artifact on the current BR ref,
 // not a PR state. A merged PR can prove publication if the source branch was deleted.
 async function publishedDesign(id,value){
  if(!BR.test(id)||value?.brId!==id||value.status!=='approved')throw Error('Invalid design publication identity.');
  if(!repository)await verify();
  const sha=await read(id);
  if(!sha){const merged=await mergedDesignPR(id,value);return merged?{...merged,published:true,prOpen:false}:null;}
  const saved=await readDesign(id,sha);
  if(!saved||JSON.stringify(saved.value)!==JSON.stringify(value)||await read(id)!==sha)return null;
  return {branch:id,sha,published:true};
 }
 async function openDesignPR(id,value){
  if(!BR.test(id)||value?.brId!==id||value.status!=='approved')throw Error('Invalid design PR identity.');
  if(!repository)await verify();
  const repoName=(owner+'/'+name).toLowerCase();
  const rows=await call('/pulls?'+new URLSearchParams({state:'open',head:owner+':'+id,base:'development',per_page:'100'}));
  if(!Array.isArray(rows)||rows.length>=100)throw Error('Could not verify open design PR inventory.');
  const matches=rows.filter(p=>p.head?.ref===id&&p.base?.ref==='development'&&p.head?.repo?.full_name?.toLowerCase()===repoName&&p.base?.repo?.full_name?.toLowerCase()===repoName);
  if(matches.length>1)throw Error('Multiple open BR pull requests.');
  const pr=matches[0];if(!pr||!Number.isInteger(pr.number))return null;
  const saved=await readDesign(id,validSha(pr.head.sha));
  if(!saved||JSON.stringify(saved.value)!==JSON.stringify(value))return null;
  return {prNumber:pr.number,prUrl:String(pr.html_url||''),merged:false,prOpen:true};
 }
 async function mergedDesignPR(id,value){
  if(!BR.test(id)||value?.brId!==id||value.status!=='approved')throw Error('Invalid design merge identity.');
  if(!repository)await verify();
  const dev=await read('development');if(!dev)return null;
  const integrated=await readDesign(id,dev);
  if(!integrated||JSON.stringify(integrated.value)!==JSON.stringify(value))return null;
  const repoName=(owner+'/'+name).toLowerCase();
  for(let page=1;page<=5;page++){
   const rows=await call('/pulls?'+new URLSearchParams({state:'closed',head:owner+':'+id,base:'development',per_page:'100',page:String(page)}));
   if(!Array.isArray(rows))throw Error('Could not verify merged design PRs.');
   for(const candidate of rows){
    if(!candidate.merged_at||!Number.isInteger(candidate.number))continue;
    const pr=await call('/pulls/'+candidate.number);
    if(pr.merged!==true||pr.head?.ref!==id||pr.base?.ref!=='development'||pr.head?.repo?.full_name?.toLowerCase()!==repoName||pr.base?.repo?.full_name?.toLowerCase()!==repoName)continue;
    const source=await readDesign(id,validSha(pr.head.sha));
    if(source&&JSON.stringify(source.value)===JSON.stringify(value))return {branch:id,sha:source.revision,prNumber:pr.number,prUrl:String(pr.html_url||''),merged:true,alreadyIntegrated:true,created:false};
   }
   if(rows.length<100)return null;
  }
  throw Error('Merged PR inventory exceeds verification limit.');
 }
 async function publishDesignPR(id,value){
  const proof=await mergedDesignPR(id,value);if(proof)return proof;
  const receipt=await publishDesign(id,value);
  const data=repository||await verify();
  if(data.permissions?.push!==true)throw Error('GitHub write permission is required to create a design pull request.');
  const lookup=async()=>{
   const rows=await call('/pulls?'+new URLSearchParams({state:'open',head:owner+':'+id,base:'development',per_page:'100'}));
   if(!Array.isArray(rows)||rows.length>=100)throw Error('Could not verify open design pull requests.');
   const matches=rows.filter(p=>p.head?.ref===id&&p.base?.ref==='development'&&p.head?.repo?.full_name?.toLowerCase()===(owner+'/'+name).toLowerCase()&&p.base?.repo?.full_name?.toLowerCase()===(owner+'/'+name).toLowerCase());
   if(matches.length>1)throw Error('Multiple open BR pull requests; reconcile before publishing.');
   return matches[0];
  };
  let pr=await lookup();
  const current=await read(id);
  if(current!==receipt.sha){
   const saved=current?await readDesign(id,current):null;
   if(!saved||JSON.stringify(saved.value)!==JSON.stringify(value))throw Error('Newer design published before PR creation; refresh the BR.');
   receipt.sha=current;
  }
  if(!pr){
   const dev=(await development()).sha;
   const comparison=await call('/compare/'+dev+'...'+receipt.sha);
   if(comparison?.ahead_by===0){const proof=await mergedDesignPR(id,value);if(proof)return proof;throw Error('No matching merged design PR could be verified.');}
   try{pr=await call('/pulls','POST',{title:id+': Publish Design',head:id,base:'development',body:'ATGV UI/UX design publication. Review the complete BR branch diff before merging. No automatic merge.'});}
   catch(error){pr=await lookup();if(!pr)throw error;}
  }
  if(!Number.isInteger(pr?.number)||pr.head?.ref!==id||pr.base?.ref!=='development')throw Error('Could not verify design pull request.');
  return {...receipt,prNumber:pr.number,prUrl:String(pr.html_url||''),alreadyIntegrated:false};
 }
 return {verify,read,development,br,readDesign,publishDesign,publishedDesign,publishDesignPR,mergedDesignPR,openDesignPR};
}
module.exports={createManager};
