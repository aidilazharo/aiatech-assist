'use strict';
const {isPocPath}=require('./project-poc-policy');
// Local-first repository indexing and bounded BR-targeted AI analysis; checkpoints contain summaries, never source bytes.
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
async function scan(worktree,{sha,git=pipeline.runGit,analyze,onProgress=async()=>{},check=()=>{},requiredPaths=[],priorityText='',workingSource=false,checkpointRoot='',checkpointIdentity='',terminal=()=>false,targeted=false,indexOnly=false,indexRoot='',indexIdentity='',maxRequests=20,maxFiles=40,modelCount=1,onFailure=async()=>{},onCooldown=async()=>{},delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
 if(!/^[a-f0-9]{40}$/i.test(sha)||(!indexOnly&&typeof analyze!=='function'))throw Error('A pinned project commit and AI source analyzer are required.');
 if(await git(worktree,'rev-parse','HEAD')!==sha)throw Error('Initial development branch does not match the selected project source.');
 const root=workingSource?await fs.realpath(worktree):'';
 const entries=workingSource?(await git(worktree,'ls-files','--cached','--others','--exclude-standard','-z')).split('\0').filter(Boolean).map(name=>({name})):(await git(worktree,'ls-tree','-r','-l',sha)).split('\n').flatMap(line=>{const m=line.match(/^100(?:644|755) blob [a-f0-9]+\s+(\d+)\t(.+)$/i);return m?[{name:m[2],size:Number(m[1])}]:[];});
 const paths=[...new Set(entries.map(e=>e.name))].filter(name=>!isPocPath(name)),metadata=new Map(entries.map(e=>[e.name,e]));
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
 // Index every eligible file locally. Hash current bytes before trusting persistent metadata.
 const sources=new Map(),skipped=[];let total=0,order=[],indexStats={reused:0,updated:0,persistent:false};
 const localIndex=targeted||indexOnly?await require('./developer-source-index').openIndex(indexRoot,indexIdentity):null;
 try{
  let indexed=0;
  for(const name of ranked){
   check();const content=await readSource(name);if(content===null){skipped.push(name);continue;}
   const digest=hash(content),count=partsFor(name,content).length;sources.set(name,{digest,count});total+=count;
   if(localIndex){localIndex.index(name,digest,content);if(++indexed%100===0)await onProgress(indexed,ranked.length,paths.length,{localIndex:true,path:name});}
  }
  order=localIndex?localIndex.rank(terms,required,name=>score(name,required,terms)):[...sources.keys()];
  if(localIndex){localIndex.prune();indexStats=localIndex.stats();}
 }finally{localIndex?.close();}
 if(!total)throw Error('No readable application source found in the project repository.');
 if(indexOnly)return {paths,scanned:sources.size,skipped,indexStats,batches:total,aiBatches:0,requests:0};
 const allBatches=total,cache=await checkpointStore(checkpointRoot,checkpointIdentity),selected=new Set(),findings=[],localOnly=new Set(),deferred=[];
 let completed=0,reused=0,requests=0,attemptCursor=0,findingsBytes=0,omittedFindings=0,aiBatches=0,consecutiveFailures=0,preferredModel=0,cooldowns=0;
 const limit=targeted?Math.max(1,Math.min(60,Number(maxRequests)||20)):Infinity;
 const models=Math.max(1,Math.min(32,Number(modelCount)||1));
 const failureKind=error=>/invalid AI project source analysis JSON/i.test(error?.message||'')?'invalid JSON':/invalid AI project source analysis shape/i.test(error?.message||'')?'invalid response shape':/timeout|timed out/i.test(error?.message||'')?'provider timeout':/empty/i.test(error?.message||'')?'empty response':'provider request failed';
 const planned=targeted?order.slice(0,Math.max(required.size,Math.min(100,Number(maxFiles)||40))):order;
 if(targeted){total=planned.reduce((n,name)=>n+sources.get(name).count,0);await onProgress(sources.size,ranked.length,paths.length,{localIndex:true,indexStats,targetedFiles:planned.length});}
 async function processBatch(batch,index,depth=0){
  check();const key=jsonHash(batch);const saved=await cache.read(key,batch);
  if(saved){reused++;return saved;}
  if(requests>=limit||consecutiveFailures>=3)return null;
  const attempts=targeted?Math.max(2,Math.min(3,models)):2;
  for(let attempt=0;attempt<attempts&&requests<limit;attempt++){
   check();let result;const meta={attempt:attemptCursor++,retry:attempt,depth,bytes:bytes(batch),modelIndex:preferredModel};
   try{
    requests++;const raw=await analyze(batch,index,total,meta);check();result=validateResult(raw,batch);
   }catch(error){
    check();if(error?.name==='AbortError'||terminal(error))throw error;
    await onFailure({index,total,path:batch[0].path,reason:failureKind(error),...meta});
    preferredModel=(preferredModel+1)%models;
    // Bounded recovery only for genuine transient provider limits/timeouts;
    // malformed JSON is repaired immediately and terminal/cancelled runs still stop.
    if(cooldowns<2&&requests<limit&&/timeout|timed out|rate.limit|allowance|quota|too many requests|\b429\b/i.test(String(error?.code||'')+' '+String(error?.message||''))){
     cooldowns++;await onCooldown({index,total,seconds:60});check();
     for(let elapsed=0;elapsed<60000;elapsed+=1000){await delay(1000);check();}
    }
    continue;
   }
   // Keep the successful model for the next request; checkpoint storage errors are not model failures.
   await cache.write(key,result);return result;
  }
  const halves=depth<4&&requests<limit?splitBatch(batch):null;
  if(!halves)return null;
  await onProgress(index,total,paths.length,{reused,requests,split:true,path:batch[0].path});
  const left=await processBatch(halves[0],index,depth+1),right=await processBatch(halves[1],index,depth+1);
  if(!left||!right)return null;
  const combined=validateResult({summary:[left.summary,right.summary].join('\n'),paths:[...left.paths,...right.paths]},batch);
  await cache.write(key,combined);return combined;
 }
 function recordResult(batch,result){
  aiBatches+=batch.units;
  for(const selectedPath of result.paths)selected.add(selectedPath);
  const finding=[...new Set(batch.parts.map(x=>x.path))].join(', ')+': '+result.summary;
  if(findingsBytes+bytes(finding)<=FINDINGS_BUDGET){findings.push(finding);findingsBytes+=bytes(finding);}else omittedFindings++;
 }
 function markLocal(batch){for(const part of batch.parts)localOnly.add(part.path);}
 async function runBatch(batch){
  const index=++completed,before=requests;
  await onProgress(index,total,paths.length,{reused,requests,path:batch.parts[0].path});
  const result=await processBatch(batch.parts,index);
  if(result){recordResult(batch,result);if(requests>before)consecutiveFailures=0;}
  else if(requests>before){consecutiveFailures++;deferred.push(batch);await onProgress(index,total,paths.length,{reused,requests,deferred:true,path:batch.parts[0].path});}
  else markLocal(batch);
 }
 // Preserve legacy per-file checkpoints first; coalesce only new small-file batches.
 let pending={parts:[],units:0};
 async function flush(){if(pending.parts.length){const batch=pending;pending={parts:[],units:0};await runBatch(batch);}}
 for(const name of planned){
  check();const content=await readSource(name);if(content===null||hash(content)!==sources.get(name).digest)throw Error('Application source changed during analysis: '+name+'. Retry to reuse unchanged checkpoints.');
  for(const parts of partsFor(name,content)){
   if(!targeted){await runBatch({parts,units:1});continue;}
   const saved=await cache.read(jsonHash(parts),parts);
   if(saved){await flush();reused++;completed++;recordResult({parts,units:1},saved);continue;}
   if(pending.parts.length&&(pending.parts.length+parts.length>8||bytes([...pending.parts,...parts])>BATCH_BYTES))await flush();
   pending.parts.push(...parts);pending.units++;
  }
 }
 await flush();
 let retries=0;
 for(const batch of deferred){
  check();let result=null;
  if(requests<limit&&consecutiveFailures<3&&retries<8){
   retries++;await onProgress(completed,total,paths.length,{reused,requests,split:true,path:batch.parts[0].path});
   result=await processBatch(batch.parts,completed);
   if(result)consecutiveFailures=0;else consecutiveFailures++;
  }
  if(result)recordResult(batch,result);else markLocal(batch);
 }
 // Local-only candidates are not represented as AI-reviewed. Full verified bytes are still mandatory for edits.
 if(omittedFindings)findings.push(omittedFindings+' lower-priority AI summaries omitted from the bounded prompt.');
 if(targeted||aiBatches<allBatches)findings.push('AI-reviewed source units: '+aiBatches+'/'+allBatches+'; other eligible files were locally indexed only. BR candidate paths: '+JSON.stringify(planned.slice(0,100)).slice(0,9000)+'. Request complete existing files before editing; filenames do not establish behavior.');
 const context=Object.create(null);let budget=CONTEXT_BUDGET;
 const fallback=targeted?[...localOnly,...planned]:[];
 for(const name of new Set([...requiredPaths,...selected,...fallback])){
  const info=sources.get(name);if(!info)continue;const content=await readSource(name);
  if(content===null||hash(content)!==info.digest)throw Error('Application source changed after analysis: '+name+'. Retry Initial Development.');
  const cost=bytes({[name]:content});if(cost>budget)continue;context[name]=content;budget-=cost;
 }
 return {paths,scanned:sources.size,skipped,findings,context,eligiblePaths:[...sources.keys()],sourceDigests:Object.fromEntries([...sources].map(([name,info])=>[name,info.digest])),batches:allBatches,targetedFiles:planned.length,aiBatches,localOnlyBatches:allBatches-aiBatches,reused,requests,omittedFindings,indexStats};
}
// Preview-first context: inventory filenames, read only essential existing files.
async function previewContext(worktree,{sha,git=pipeline.runGit,requiredPaths=[],candidatePaths=[],check=()=>{},read}){
 if(!/^[a-f0-9]{40}$/i.test(sha)||await git(worktree,'rev-parse','HEAD')!==sha)throw Error('Preview source baseline changed.');
 if(typeof read!=='function')throw Error('A guarded full-source reader is required.');
 const paths=[...new Set((await git(worktree,'ls-files','--cached','--others','--exclude-standard','-z')).split('\0').filter(Boolean))];
 const eligiblePaths=paths.filter(name=>{
  try{return !isPocPath(name)&&sourceExt.test(name)&&!excluded.test(name)&&pipeline.safeRelative(name)===name;}catch{return false;}
 });
 const eligible=new Set(eligiblePaths),context=Object.create(null),sourceDigests=Object.create(null),skipped=[];
 let budget=CONTEXT_BUDGET;
 for(const name of new Set([...requiredPaths,...candidatePaths.slice(0,12)])){
  check();if(!eligible.has(name))continue;
  let content;
  try{content=await read(name);}catch(error){check();skipped.push(name);continue;}
  check();if(!validSource(content)||Buffer.byteLength(content,'utf8')>MAX_FILE_BYTES){skipped.push(name);continue;}
  const size=bytes({[name]:content});if(size>budget)continue;
  context[name]=content;sourceDigests[name]=hash(content);budget-=size;
 }
 return {paths,eligiblePaths,context,sourceDigests,skipped,scanned:Object.keys(context).length,previewFirst:true,findings:['Pre-development: limited full-source context; repository-wide indexing is deferred until after browser preview. Existing files not supplied in full must be retrieved before modification.']};
}
function assertInspected(files,scan){
 const known=new Set(scan.paths.map(p=>p.toLowerCase()));
 const missing=files.map(f=>f.path).filter(p=>known.has(p.toLowerCase())&&!Object.hasOwn(scan.context,p));
 if(missing.length)throw Error('AI attempted to replace existing files without full source context: '+missing.join(', ')+'. Refine the source analysis before retrying.');
}
module.exports={scan,previewContext,assertInspected,BATCH_BYTES};
