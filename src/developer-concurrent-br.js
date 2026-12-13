'use strict';
// Only conflicts in concurrent BR publication favor the current remote tip.
// The candidate and both histories are retained as parents; no force rewrite.
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {requireAncestor}=require('./git-ancestry');
async function publish({net,repo,id,base,commit,stage,check=()=>{},progress=async()=>{},validateCandidate,message,testFiles=[]}){
 if(!/^BR-\d{1,6}$/.test(id)||!['pre','initial','full'].includes(stage)||![base,commit].every(x=>/^[a-f0-9]{40}$/.test(x)))throw Error('Invalid concurrent BR publication.');
 for(let attempt=0;attempt<4;attempt++){
  check();const latest=await net.fetch(id);
  if(!latest)throw Error('BR branch disappeared. Local commit preserved.');
  if(latest===commit)return commit;
  if(latest===base){
   try{await net.push(id,commit,base);return commit;}
   catch(error){if(await net.remote(id)===base)throw error;continue;}
  }
  await requireAncestor(net.git,repo,base,latest,'Concurrent BR remote history');
  // A different approved design is a semantic change, not merely a text conflict.
  const handoff='design/'+id+'/handoff.json';
  const designChange=await net.git(repo,'diff','--name-only',base,latest,'--',handoff);
  if(designChange)throw Error('A newer approved design was published during development. Existing commits preserved; refresh the design and revalidate against it.');
  await progress('verify','Concurrent BR update detected. Merging local candidate with latest remote '+latest.slice(0,12)+'; latest remote wins overlapping text conflicts.');
  const parent=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-br-concurrent-')),worktree=path.join(parent,'application');
  let added=false;
  try{
   await net.git(repo,'worktree','add','--detach',worktree,latest);added=true;
   // -X ours keeps the latest remote conflicting hunks, while accepting
   // non-overlapping edits from the local candidate. Structural conflicts stop.
   const hooks=path.join(parent,'empty-hooks');await fs.mkdir(hooks);
   await net.git(worktree,'-c','core.hooksPath='+hooks,'-c','commit.gpgsign=false','merge','--no-commit','--no-ff','-X','ours',commit);
   if(await net.git(worktree,'ls-files','-u'))throw Error('Structural BR conflict requires review; both commits preserved.');
   await net.git(worktree,'diff','--cached','--check');
   for(const file of testFiles){
    const staged=await net.git(worktree,'ls-files','-s','--',file),original=await net.git(repo,'ls-tree',commit,'--',file);
    if(!staged||!original||staged.split(/\s+/)[1]!==original.split(/\s+/)[2])throw Error('Concurrent change altered a locked test: '+file);
   }
   // Do not create an authoritative stage receipt until its new tree is validated.
   const tree=await net.git(worktree,'write-tree');
   const sha=await net.git(worktree,'-c','user.name=ATGV','-c','user.email=atgv-local@localhost','commit-tree',tree,'-p',latest,'-p',commit,'-m',message);
   await net.git(worktree,'reset','--hard',sha);
   if(stage!=='pre'){
    if(typeof validateCandidate!=='function')throw Error('Concurrent tested stage requires fresh validation.');
    const proof=await validateCandidate({sha,worktree});
    if(!proof?.passed)throw Error('Concurrent BR merge failed validation. Local and remote commits preserved.');
   }
   check();if(await net.git(worktree,'rev-parse','HEAD')!==sha||await net.git(worktree,'status','--porcelain','--untracked-files=all'))throw Error('Concurrent merge candidate changed during validation.');
   if(await net.remote(id)!==latest)continue;
   try{await net.push(id,sha,latest);return sha;}
   catch(error){if(await net.remote(id)===latest)throw error;}
  }finally{
   if(added)await net.git(repo,'worktree','remove','--force',worktree).catch(()=>{});
   await fs.rm(parent,{recursive:true,force:true});
  }
 }
 throw Error('BR changed repeatedly during publication. Retry; original local commit and remote history are preserved.');
}
module.exports={publish};
