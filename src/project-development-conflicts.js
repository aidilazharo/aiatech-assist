'use strict';
// A fresh detached worktree, never the user's repository or application output.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
const exec=promisify(execFile),SHA=/^[a-f0-9]{40}$/;
const markers=/^(?:<{7}|={7}|>{7}|\|{7})(?:\s|$)/m;
const secret=/PRIVATE KEY|(?:gh[pousr]_|github_pat_|sk-)[A-Za-z0-9_-]{20,}|(?:password|api[_-]?key|client[_-]?secret|access[_-]?token)\s*[:=]\s*['"][^'"]+/i;
function eligible(name){
 return typeof name==='string'&&name.length<=240&&/^[A-Za-z0-9_./-]+$/.test(name)&&
  name.split('/').every(p=>p&&p!=='.'&&p!=='..'&&!p.startsWith('.')&&!/^(?:node_modules|vendor|artifacts|secrets?|credentials?|tests?|__tests__|e2e|fixtures|scripts|dist|build|coverage|poc|atgv-design)$/i.test(p))&&
  !/(?:^|\/)(?:package(?:-lock)?\.json|[^/]*(?:lock|config|test|spec|secret|credential|auth|migration)[^/]*)$/i.test(name)&&
  /\.(?:[cm]?[jt]sx?|css|scss|html|vue|svelte|md|py|java|cs|php|go|rs)$/i.test(name);
}
async function readBlob(root,sha){
 if(!SHA.test(sha))throw Error('Invalid merge blob.');
 const {stdout}=await exec('git',['cat-file','blob',sha],{cwd:root,encoding:'buffer',maxBuffer:48000,timeout:30000,windowsHide:true});
 const value=new TextDecoder('utf-8',{fatal:true}).decode(stdout);
 if(value.includes('\0')||secret.test(value))throw Error('Binary or sensitive conflict requires manual resolution.');
 return value;
}
async function regularFile(root,name){
 const parts=name.split('/');let current=root;
 for(let i=0;i<parts.length;i++){
  current=path.join(current,parts[i]);const st=await fs.lstat(current);
  if(st.isSymbolicLink()||(i===parts.length-1?!st.isFile()||st.nlink!==1:!st.isDirectory()))throw Error('Unsafe conflict path: '+name);
 }
 return current;
}
async function resolveConflicts({root,git,approvedSha,remoteSha,resolve,check=()=>{},onProgress=async()=>{}}){
 if(![approvedSha,remoteSha].every(x=>SHA.test(x))||typeof resolve!=='function')throw Error('Conflict resolution is unavailable.');
 const parent=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-merge-')),worktree=path.join(parent,'application');
 check();await git(root,'worktree','add','--detach',worktree,remoteSha);
 try{
  try{await git(worktree,'-c','user.name=ATGV','-c','user.email=atgv-local@localhost','merge','--no-commit','--no-ff',approvedSha);}
  catch(error){if(Number(error.code)!==1)throw error;}
  const rows=(await git(worktree,'ls-files','-u','-z')).split('\0').filter(Boolean),files=new Map();
  for(const row of rows){
   const m=/^(100644|100755) ([a-f0-9]{40}) ([123])\t(.+)$/.exec(row);
   if(!m||!eligible(m[4]))throw Error('Protected, binary, renamed or unsupported conflict requires review.');
   const stages=files.get(m[4])||{};stages[m[3]]={mode:m[1],sha:m[2]};files.set(m[4],stages);
  }
  if(files.size>12)throw Error('Too many conflicting files for bounded automatic repair.');
  // Validate every conflict before sending any source to the configured model.
  const inputs=[];
  for(const [name,stages] of files){
   if(!stages[2]||!stages[3]||stages[2].mode!==stages[3].mode||(stages[1]&&stages[1].mode!==stages[2].mode))throw Error('Delete/modify or file-mode conflict requires review: '+name);
   await regularFile(worktree,name);
   const [base,development,approved]=await Promise.all([stages[1]?readBlob(worktree,stages[1].sha):Promise.resolve(null),readBlob(worktree,stages[2].sha),readBlob(worktree,stages[3].sha)]);
   if(Buffer.byteLength(JSON.stringify({base,development,approved}))>65000)throw Error('Conflict exceeds the safe AI source budget: '+name);
   inputs.push({name,base,development,approved});
  }
  for(const input of inputs){
   check();await onProgress('Resolving source conflict: '+input.name);
   const value=await resolve(input);check();
   if(typeof value!=='string'||!value.trim()||Buffer.byteLength(value)>65000||value.includes('\0')||markers.test(value)||secret.test(value))throw Error('Invalid or unresolved merge result: '+input.name);
   await fs.writeFile(await regularFile(worktree,input.name),value,'utf8');
   await git(worktree,'add','--',':(literal)'+input.name);
  }
  if(await git(worktree,'ls-files','-u'))throw Error('Unresolved Git index entries remain.');
  await git(worktree,'diff','--cached','--check');
  if(await git(worktree,'rev-parse','MERGE_HEAD')!==approvedSha||await git(worktree,'rev-parse','HEAD')!==remoteSha)throw Error('Merge identity changed before commit.');
  check();await git(worktree,'-c','user.name=ATGV','-c','user.email=atgv-local@localhost','commit','--no-edit');
  const sha=await git(worktree,'rev-parse','HEAD');
  if(!SHA.test(sha)||await git(worktree,'show','-s','--format=%P',sha)!==remoteSha+' '+approvedSha)throw Error('Resolved merge parents did not verify.');
  return {sha,worktree};
 }catch(error){throw Error('Automatic merge recovery stopped; isolated worktree retained at '+worktree+'. '+String(error.message||error).slice(0,350));}
}
module.exports={eligible,resolveConflicts};
