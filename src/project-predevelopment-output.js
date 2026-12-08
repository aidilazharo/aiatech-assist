'use strict';
const {isPocPath}=require('./project-poc-policy');
// Local output snapshots are review artifacts, never test or delivery evidence.
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {checkPath}=require('./ux-ticket-designs');
const {safeKey}=require('./developer-task-artifacts');
const {ensure}=require('./project-artifacts');
const exporter=require('./ux-prototype-export');
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
function brSegment(brId){if(!/^BR-[0-9]+$/i.test(String(brId||'')))throw Error('Invalid output BR identity.');return String(brId).toUpperCase();}
async function write(root,file,text){
 await checkPath(root,file);await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});await checkPath(root,file);
 const tmp=file+'.'+crypto.randomUUID()+'.tmp';
 try{await fs.writeFile(tmp,text,{flag:'wx',mode:0o600});await fs.rename(tmp,file);}
 finally{await fs.rm(tmp,{force:true}).catch(()=>{});}
}
async function sourceBundle(root,dir,record){
 const screens=(record.prototype?.screens||[]).map(screen=>({...screen,purpose:String(screen.purpose||'').slice(0,600)}));
 const normalized={...record,exists:true,status:'approved',designFramework:record.repositorySource?.hasDesign?'repository':record.designFramework||'aia-qi',sourceStoryKey:record.sourceStoryKey||record.key,prototype:{...record.prototype,screens}};
 const generated=require('./ux-frontend-code').generate(normalized,normalized.sourceStoryKey);
 const sourceDir=path.join(dir,'revision-'+record.revisionNumber,'source'),manifestFile=path.join(sourceDir,'manifest.json');
 const expected=Object.entries(generated.files).sort(([a],[b])=>a.localeCompare(b)).map(([name,content])=>({name,sha256:digest(content)}));
 const manifest={schema:1,key:safeKey(record.key),revision:record.revisionNumber,files:expected};
 await checkPath(root,manifestFile);
 const old=await fs.readFile(manifestFile,'utf8').catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
 if(old&&JSON.stringify(JSON.parse(old))!==JSON.stringify(manifest))throw Error('Prototype revision source changed; generate a new design version.');
 const files=[];
 for(const row of expected){
  if(!allowedSource(row.name))throw Error('Unsafe prototype source path.');
  const file=path.join(sourceDir,...row.name.split('/'));
  await checkPath(root,file);
  let content=await fs.readFile(file,'utf8').catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  if(content===null){await write(root,file,generated.files[row.name]);content=await fs.readFile(file,'utf8');}
  if(digest(content)!==row.sha256)throw Error('Saved prototype source integrity mismatch: '+row.name);
  files.push({path:row.name,content});
 }
 if(!old)await write(root,manifestFile,JSON.stringify(manifest,null,2)+'\n');
 return {sourceDir,files};
}
async function savePrototype(root,record){
 const base=await ensure(root),key=safeKey(record.key);
 const dir=path.join(base,'output',record.sourceBrId?brSegment(record.sourceBrId):'unlinked','prototype',key);
 const html=path.join(dir,'index.html'),meta=path.join(dir,'design-reference.json');
 const data={schema:1,status:record.status,brId:record.sourceBrId||'',jiraKey:key,revision:record.revision,record};
 if(record.status==='review'||record.status==='approved'){
  // Save the interactive preview before bundling native source. A source
  // export error must not erase the successfully generated design.
  await write(root,html,exporter.render(record));
  await write(root,meta,JSON.stringify(data,null,2)+'\n');
  await sourceBundle(root,dir,record);
 }
 else{await checkPath(root,html);await fs.rm(html,{force:true});}
 await write(root,meta,JSON.stringify(data,null,2)+'\n');
 return dir;
}
// Materialize the exact validated handoff before generation, including shared
// designs authored on another workstation; read it back as the prompt source.
async function begin(root,brId,revision,handoff,{aiFallback=false,reason=''}={}){
 const base=await ensure(root),dir=path.join(base,'output',brSegment(brId),'runs',crypto.randomUUID());
 const file=path.join(dir,'design-reference.json');
 if(aiFallback&&(!Array.isArray(handoff)||handoff.length))throw Error('AI fallback cannot be recorded as an approved handoff.');
 const body=JSON.stringify(handoff);
 await write(root,file,body);
 const saved=await fs.readFile(file,'utf8');
 if(digest(saved)!==digest(body))throw Error('Output design reference changed while saving.');
 const sources=[];
 for(const row of JSON.parse(saved)){
  if(!row.sourceTicketKey||!row.screens?.length)continue;
  const key=safeKey(row.sourceTicketKey);
  const screens=row.screens.map((screen,i)=>({...screen,...(i===0&&row.screens.length===1&&row.derivedVisualContract?{visualContract:row.derivedVisualContract}:{}),...(i===0&&row.screens.length===1&&row.frontendSnapshot?{frontendSnapshot:row.frontendSnapshot}:{})}));
  const record={exists:true,key,status:'approved',sourceBrId:brId,sourceStoryKey:row.sourceStoryKey||key,revisionNumber:row.number||1,designFramework:row.designFramework,repositorySource:row.repositorySource,handoff:{summary:row.summary},prototype:{screens}};
  const local=path.join(base,'output',brSegment(brId),'prototype',key);
  // Reuse exact local source bytes; reconstruct only when a shared design was authored on another machine.
  const bundle=await sourceBundle(root,local,record);
  sources.push({key,revision:record.revisionNumber,files:bundle.files});
  await write(root,path.join(dir,'prototype',key,'index.html'),exporter.render(record));
 }
 if(aiFallback)await write(root,path.join(dir,'ai-design-fallback.json'),JSON.stringify({schema:1,brId,revision,source:'ai-generated-fallback',designerApproved:false,reason:String(reason).slice(0,300),status:'untested-local-draft'},null,2)+'\n');
 await write(root,path.join(dir,'manifest.json'),JSON.stringify({schema:1,brId,revision,status:'generating-untested',designDigest:digest(saved),...(aiFallback?{designSource:'ai-generated-fallback',designerApproved:false}:{})},null,2)+'\n');
 return {dir,handoff:JSON.parse(saved),designDigest:digest(saved),sources};
}
function allowedSource(name){
 const parts=String(name).split('/');
 return !!name&&!isPocPath(name)&&!path.isAbsolute(name)&&!name.includes('\\')&&!name.includes(':')&&parts.every(p=>p&&p!=='.'&&p!=='..'&&!/[\x00-\x1f]/.test(p)&&!(/^(?:\.git|\.atgv|node_modules|vendor|coverage|artifacts|\.env(?:\.|$)|\.npmrc|\.netrc|\.pypirc|\.ssh|secrets?|credentials?|id_(?:rsa|ed25519)|\.aws|\.azure)$/i.test(p)||/^\.env\./i.test(p)||/\.(?:pem|key|pfx|p12|jks|kdbx)$/i.test(p)));
}
// Export a complete tracked source tree plus generated files, not dependencies,
// local credentials, Git history, or untracked user files. No code is executed.
async function saveApplication(root,output,run,check){
 const git=require('./developer-br-pipeline').runGit;
 const names=new Set((await git(run.worktree,'ls-files','-z')).split('\0').filter(Boolean));
 for(const name of run.files||[])names.add(name);
 const sourceRoot=await fs.realpath(run.worktree),app=path.join(output.dir,'application');
 const files=[];
 for(const name of names){
  check();if(!allowedSource(name))continue;
  const from=path.join(sourceRoot,...name.split('/')),to=path.join(app,...name.split('/'));
  const st=await fs.lstat(from).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  if(!st?.isFile()||st.isSymbolicLink())continue;
  await checkPath(sourceRoot,from);await checkPath(root,to);await fs.mkdir(path.dirname(to),{recursive:true,mode:0o700});await checkPath(root,to);
  await fs.copyFile(from,to,require('node:fs').constants.COPYFILE_EXCL);files.push(name);
 }
 await write(root,path.join(output.dir,'manifest.json'),JSON.stringify({schema:1,brId:run.brId,revision:run.revision,branch:run.branch,baseSha:run.baseSha,status:'untested-source-ready',designDigest:output.designDigest,application:'application',files},null,2)+'\n');
 return app;
}
async function markRunning(root,output,run){
 const file=path.join(output.dir,'manifest.json');await checkPath(root,file);
 const manifest=JSON.parse(await fs.readFile(file,'utf8'));
 await write(root,file,JSON.stringify({...manifest,status:run.partialPreview?'partial-untested-running':'untested-running',partialReason:run.partialReason||'',previewKind:run.previewKind||'frontend',application:'../../../application',frontendUrl:run.previewKind==='mock-api'?'':run.previewUrl,brPreviewRoute:run.brPreviewRoute||'',backendUrl:run.apiUrl||'',mockRuntime:!!run.mockRuntime,previewWarnings:run.previewWarnings||[],...(run.preDevelopment?{designSource:run.designSource||'linked-design-reference',designerApproved:false,designParityVerified:false}:{}),testsRun:false,buildRun:false},null,2)+'\n');
}
module.exports={savePrototype,begin,saveApplication,markRunning,allowedSource,sourceBundle};
