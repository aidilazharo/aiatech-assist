'use strict';
// Bounded per-file AI batches; checkpoints contain summaries, never source bytes.
const pipeline=require('./developer-br-pipeline');
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const sourceExt=/\.(?:[cm]?[jt]sx?|css|scss|sass|less|html|json|vue|svelte|sql|java|cs|xml|py|go|php|razor|md|yaml|yml|rs|kt|swift)$/i;
const excluded=/(?:^|\/)(?:\.[^/]+|node_modules|dist|build|coverage|vendor|secrets?|credentials?|private|data|\.next|\.nuxt|bin|obj|target|__pycache__)(?:\/|$)|(?:lock\.json|yarn\.lock|pnpm-lock\.yaml)$|(?:secret|credential|password|token)[^/]*\.(?:json|ya?ml|txt)$/i;
const sensitive=/-----BEGIN [^-]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|sk-)[A-Za-z0-9_]{15,}|(?:api[_-]?key|client[_-]?secret|password|access[_-]?token)\s*[:=]\s*["'][^"'\n]{8,}["']/i;
const BATCH_BYTES=48000,MAX_FILE_BYTES=180000,CONTEXT_BUDGET=110000,FINDINGS_BUDGET=30000;
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const jsonHash=value=>hash(JSON.stringify(value));
const bytes=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
function validSource(content){return typeof content==='string'&&!content.includes('\u0000')&&!content.includes('\ufffd')&&!sensitive.test(content);}
function score(name,required,terms){
 if(required.has(name))return 10000;
 const lower=name.toLowerCase();let rank=0;
 for(const term of terms)if(lower.includes(term))rank+=10;
 if(/(?:^|\/)(?:src|app|pages|routes|components|api|server|backend|frontend|controllers|services|models)(?:\/|$)/i.test(name))rank+=8;
 if(/(?:^|\/)(?:app|main|index|routes|server|api|package)\.[^/]+$/i.test(name))rank+=5;
 if(/(?:^|\/)(?:tests?|docs?|examples?|fixtures?)(?:\/|$)|\.(?:test|spec)\./i.test(name))rank-=12;
 return rank;
}
// Split by serialized UTF-8 size, not character count. No cumulative limit.
function partsFor(name,content){
 const parts=[];
 for(let offset=0;offset<Math.max(1,content.length);){
  let end=Math.min(content.length,offset+20000),part={path:name,offset,content:content.slice(offset,end)};
  while(bytes([part])>BATCH_BYTES){end=offset+Math.max(1,Math.floor((end-offset)/2));part={path:name,offset,content:content.slice(offset,end)};}
  parts.push(part);offset=Math.max(end,offset+1);
 }
 const batches=[];let batch=[];
 for(const part of parts){if(batch.length&&bytes([...batch,part])>BATCH_BYTES){batches.push(batch);batch=[];}batch.push(part);}
 if(batch.length)batches.push(batch);
 return batches;
}
function validateResult(raw,batch){
 let result;try{result=typeof raw==='string'?JSON.parse(raw.replace(/^\s*\x60\x60\x60(?:json)?\s*/i,'').replace(/\x60\x60\x60\s*$/,'').trim()):raw;}catch{throw Error('Invalid AI project source analysis JSON.');}
 if(!result||typeof result.summary!=='string'||!Array.isArray(result.paths))throw Error('Invalid AI project source analysis shape.');
 const allowed=new Set(batch.map(x=>x.path));
 const summary=result.summary.trim().slice(0,1400);
 return {summary:validSource(summary)?summary:'Source analysis summary omitted because it may contain sensitive content.',paths:[...new Set(result.paths.filter(name=>allowed.has(name)))]};
}
async function checkpointStore(root,identity){
 if(!root)return {read:async()=>null,write:async()=>{}};
 if(typeof identity!=='string'||!identity)throw Error('A scoped BR identity is required for source scan checkpoints.');
 await fs.mkdir(root,{recursive:true,mode:0o700});
 const dir=path.join(await fs.realpath(root),hash('initial-scan-v2\n'+identity));
 await fs.mkdir(dir,{recursive:true,mode:0o700});
 const stat=await fs.lstat(dir);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Unsafe source scan checkpoint directory.');
 const fileFor=key=>path.join(dir,key+'.json');
 return {read:async(key,batch)=>{
  const file=fileFor(key);try{
   const st=await fs.lstat(file);if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>16000)return null;
   const saved=JSON.parse(await fs.readFile(file,'utf8'));
   if(saved.schema!==2||saved.key!==key||saved.resultHash!==jsonHash(saved.result))return null;
   return validateResult(saved.result,batch);
  }catch{return null;}
 },write:async(key,result)=>{
  const file=fileFor(key),temp=file+'.'+crypto.randomUUID()+'.tmp';
  try{await fs.writeFile(temp,JSON.stringify({schema:2,key,result,resultHash:jsonHash(result)})+'\n',{flag:'wx',mode:0o600});await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true}).catch(()=>{});}
 }};
}
function splitBatch(batch){
 if(batch.length>1){const middle=Math.ceil(batch.length/2);return [batch.slice(0,middle),batch.slice(middle)];}
 const part=batch[0];if(part.content.length<2000)return null;
 const middle=Math.ceil(part.content.length/2);
 return [[{...part,content:part.content.slice(0,middle)}],[{...part,offset:part.offset+middle,content:part.content.slice(middle)}]];
}
async function scan(worktree,{sha,git=pipeline.runGit,analyze,onProgress=async()=>{},check=()=>{},requiredPaths=[],priorityText='',workingSource=false,checkpointRoot='',checkpointIdentity='',terminal=()=>false,maxRequests=Infinity,onFailure=async()=>{}}){
 if(!/^[a-f0-9]{40}$/i.test(sha)||typeof analyze!=='function')throw Error('A pinned project commit and AI source analyzer are required.');
 if(await git(worktree,'rev-parse','HEAD')!==sha)throw Error('Initial development branch does not match the selected project source.');
 const root=workingSource?await fs.realpath(worktree):'';
 const entries=workingSource?(await git(worktree,'ls-files','--cached','--others','--exclude-standard','-z')).split('\0').filter(Boolean).map(name=>({name})):(await git(worktree,'ls-tree','-r','-l',sha)).split('\n').flatMap(line=>{const m=line.match(/^100(?:644|755) blob [a-f0-9]+\s+(\d+)\t(.+)$/i);return m?[{name:m[2],size:Number(m[1])}]:[];});
 const paths=[...new Set(entries.map(e=>e.name))],metadata=new Map(entries.map(e=>[e.name,e]));
 const required=new Set(requiredPaths),terms=[...new Set(String(priorityText).toLowerCase().match(/[a-z][a-z0-9]{4,}/g)||[])].filter(t=>!['business','requirement','requirements','should','shall','system','application','provide','process','acceptance','criteria'].includes(t)).slice(0,80);
 const ranked=paths.filter(name=>sourceExt.test(name)&&!excluded.test(name)).sort((a,b)=>score(b,required,terms)-score(a,required,terms)||a.localeCompare(b));
 async function readSource(name){
  check();try{if(pipeline.safeRelative(name)!==name)return null;}catch{return null;}
  let content;
  if(workingSource){
   let file=root;const segments=name.split('/');
   for(const [i,segment] of segments.entries()){
    file=path.join(file,segment);const st=await fs.lstat(file).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
    if(!st||st.isSymbolicLink()||(i<segments.length-1?!st.isDirectory():!st.isFile()||st.nlink!==1||st.size>MAX_FILE_BYTES))return null;
   }
   if(!(await fs.realpath(file)).startsWith(root+path.sep))return null;
   content=await fs.readFile(file,'utf8');
  }else{if(metadata.get(name).size>MAX_FILE_BYTES)return null;content=await git(worktree,'show',sha+':'+name);}
  return validSource(content)&&Buffer.byteLength(content,'utf8')<=MAX_FILE_BYTES?content:null;
 }
 // Inventory each file once; hold only its digest and batch count, not the whole repository in memory.
 const sources=new Map(),skipped=[];let total=0;
 for(const name of ranked){check();const content=await readSource(name);if(content===null){skipped.push(name);continue;}const count=partsFor(name,content).length;sources.set(name,{digest:hash(content),count});total+=count;}
 if(!total)throw Error('No readable application source found in the project repository.');
 const cache=await checkpointStore(checkpointRoot,checkpointIdentity),selected=new Set(),findings=[],deferred=[],localOnly=new Set();let completed=0,reused=0,requests=0,attemptCursor=0,findingsBytes=0,omittedFindings=0,aiBatches=0,consecutiveFailures=0,failedBatches=0;
 const budget=Number.isFinite(maxRequests)?Math.max(0,Math.floor(maxRequests)):Infinity;
 const failureKind=error=>/invalid AI project source analysis JSON/i.test(error?.message||'')?'invalid JSON':/invalid AI project source analysis shape/i.test(error?.message||'')?'invalid response shape':/timeout|timed out/i.test(error?.message||'')?'provider timeout':/empty/i.test(error?.message||'')?'empty response':'provider request failed';
 async function processBatch(batch,index,depth=0){
  check();const key=jsonHash(batch);const saved=await cache.read(key,batch);
  if(saved){reused++;return saved;}
  if(requests>=budget||consecutiveFailures>=3)return null;
  for(let attempt=0;attempt<2&&requests<budget;attempt++){
   check();let result;const meta={attempt:attemptCursor++,retry:attempt,depth,bytes:bytes(batch)};
   try{
    requests++;const raw=await analyze(batch,index,total,meta);check();
    result=validateResult(raw,batch);
   }catch(error){
    check();if(error?.name==='AbortError'||terminal(error))throw error;
    await onFailure({index,total,path:batch[0].path,reason:failureKind(error),...meta});
    continue;
   }
   // Storage errors are not model failures. Never label an unwritten checkpoint successful.
   await cache.write(key,result);return result;
  }
  const halves=depth<4&&requests<budget?splitBatch(batch):null;
  if(!halves)return null;
  await onProgress(index,total,paths.length,{reused,requests,split:true,path:batch[0].path});
  const left=await processBatch(halves[0],index,depth+1),right=await processBatch(halves[1],index,depth+1);
  if(!left||!right)return null;
  const combined=validateResult({summary:[left.summary,right.summary].join('\n'),paths:[...left.paths,...right.paths]},batch);
  await cache.write(key,combined);return combined;
 }
 function recordResult(name,result){
  aiBatches++;
  for(const selectedPath of result.paths)selected.add(selectedPath);
  const finding=name+': '+result.summary;
  if(findingsBytes+bytes(finding)<=FINDINGS_BUDGET){findings.push(finding);findingsBytes+=bytes(finding);}else omittedFindings++;
 }
 for(const [name,info] of sources){
  check();const content=await readSource(name);if(content===null||hash(content)!==info.digest)throw Error('Application source changed during analysis: '+name+'. Retry to reuse unchanged checkpoints.');
  let partIndex=0;
  for(const batch of partsFor(name,content)){
   const index=++completed,before=requests,position=partIndex++;
   if(requests<budget&&consecutiveFailures<3||index===total||index%25===0)await onProgress(index,total,paths.length,{reused,requests,path:name,localOnly:requests>=budget||consecutiveFailures>=3});
   const result=await processBatch(batch,index);
   if(result){recordResult(name,result);if(requests>before)consecutiveFailures=0;continue;}
   if(requests>before){
    consecutiveFailures++;deferred.push({name,index,position});
    await onProgress(index,total,paths.length,{reused,requests,path:name,deferred:true});
   }else localOnly.add(name);
  }
 }
 // Retry a bounded number of failed batches after other work. A provider-wide outage
 // opens the circuit for this run; cached summaries and local source remain usable.
 let deferredRetries=0;
 for(const item of deferred){
  check();let result=null;
  if(requests<budget&&consecutiveFailures<3&&deferredRetries<8){
   deferredRetries++;
   const content=await readSource(item.name);
   if(content===null||hash(content)!==sources.get(item.name).digest)throw Error('Application source changed during analysis: '+item.name+'. Retry to reuse unchanged checkpoints.');
   const batch=partsFor(item.name,content)[item.position];
   await onProgress(item.index,total,paths.length,{reused,requests,path:item.name,split:true});
   result=await processBatch(batch,item.index);
   if(result)consecutiveFailures=0;else consecutiveFailures++;
  }
  if(result)recordResult(item.name,result);else{failedBatches++;localOnly.add(item.name);}
 }
 if(omittedFindings)findings.push(omittedFindings+' lower-priority AI batch summaries omitted from the bounded prompt. Request full existing files before editing.');
 if(aiBatches<total)findings.push('Coverage: '+aiBatches+'/'+total+' batches have AI summaries; '+(total-aiBatches)+' are locally indexed only (AI unavailable or request budget reached). Do not infer behavior from filenames. Locally indexed paths include: '+JSON.stringify([...localOnly].slice(0,60)).slice(0,6500)+'. Request and inspect full source before editing.');
 const context=Object.create(null);let contextBudget=CONTEXT_BUDGET;
 const fallbackPaths=[...new Set([...deferred.map(item=>item.name).filter(name=>localOnly.has(name)),...localOnly])].slice(0,16);
 for(const name of new Set([...requiredPaths,...selected,...fallbackPaths])){
  const info=sources.get(name);if(!info)continue;const content=await readSource(name);
  if(content===null||hash(content)!==info.digest)throw Error('Application source changed after analysis: '+name+'. Retry Initial Development.');
  const cost=bytes({[name]:content});if(cost>contextBudget)continue;context[name]=content;contextBudget-=cost;
 }
 return {paths,scanned:sources.size,skipped,findings,context,eligiblePaths:[...sources.keys()],sourceDigests:Object.fromEntries([...sources].map(([name,info])=>[name,info.digest])),batches:total,reused,requests,omittedFindings,aiBatches,localOnlyBatches:total-aiBatches,failedBatches};
}
function assertInspected(files,scan){
 const known=new Set(scan.paths.map(p=>p.toLowerCase()));
 const missing=files.map(f=>f.path).filter(p=>known.has(p.toLowerCase())&&!Object.hasOwn(scan.context,p));
 if(missing.length)throw Error('AI attempted to replace existing files without full source context: '+missing.join(', ')+'. Refine the source analysis before retrying.');
}
module.exports={scan,assertInspected,BATCH_BYTES};
