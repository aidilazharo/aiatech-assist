'use strict';
// Local artifact files retain provenance and stay separate from canonical approvals.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const artifacts=require('./project-artifacts');
const {withLock,replaceFileWithRetry}=require('./file-lock');
const {extract}=require('./project-source-visuals');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const stat=p=>fs.lstat(p).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
const validPart=p=>/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,179}$/.test(p)&&p!=='.'&&p!=='..';
async function directory(root,parts){
 let dir=root;
 for(const part of parts){
  if(!validPart(part))throw Error('Invalid artifact path.');
  dir=path.join(dir,part);
  await fs.mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  const s=await fs.lstat(dir);if(!s.isDirectory()||s.isSymbolicLink())throw Error('Unsafe artifact directory.');
 }
 return dir;
}
// Replace a derived file atomically without following symlinks or hard links.
async function write(dir,name,bytes){
 if(!validPart(name))throw Error('Invalid artifact filename.');
 const file=path.join(dir,name);
 const check=async()=>{
  const folder=await fs.lstat(dir),old=await stat(file);
  if(!folder.isDirectory()||folder.isSymbolicLink()||old&&(!old.isFile()||old.isSymbolicLink()||old.nlink!==1))throw Error('Unsafe artifact file.');
 };
 await check();
 const temp=file+'.'+crypto.randomUUID()+'.tmp';
 try{await fs.writeFile(temp,bytes,{flag:'wx',mode:0o600});await replaceFileWithRetry(temp,file,{check});}
 finally{await fs.rm(temp,{force:true}).catch(()=>{});}
}
const json=(dir,name,value)=>write(dir,name,Buffer.from(JSON.stringify(value,null,2)+'\n'));
async function read(dir,name){
 const file=path.join(dir,name),s=await stat(file);
 if(!s||!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>1024*1024)return null;
 return JSON.parse(await fs.readFile(file,'utf8'));
}
// Store exact source bytes and extracted visuals once per verified checksum.
async function saveSource(root,{bytes,name,checksum,scope=[],execute}){
 const digest=sha(bytes),ext=path.extname(String(name)).toLowerCase();
 if(!['.pdf','.docx','.xlsx'].includes(ext)||bytes.length>12*1024*1024||checksum&&digest!==checksum)throw Error('Source artifact checksum or format invalid.');
 const base=await artifacts.ensure(root),dir=await directory(base,[...scope,'references','business-analyst',digest]);
 return withLock(path.join(dir,'manifest.json'),async()=>{
  const original='source'+ext;
  const previous=await read(dir,'manifest.json').catch(()=>null);
  const source=await stat(path.join(dir,original));
  if(previous?.sha256===digest&&source?.isFile()&&!source.isSymbolicLink()&&source.nlink===1&&sha(await fs.readFile(path.join(dir,original)))===digest){
   let complete=true;
   for(const item of previous.visuals||[]){
    if(!validPart(item.name)){complete=false;break;}
    const file=path.join(dir,item.name),s=await stat(file);
    if(!s?.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size!==item.bytes||sha(await fs.readFile(file))!==item.sha256){complete=false;break;}
   }
   if(complete)return previous;
  }
  await write(dir,original,bytes);
  let result;
  try{result=await extract(bytes,ext,{execute});}catch{result={visuals:[],warnings:['Source visual extraction failed; original retained.']};}
  const visuals=[];
  for(const item of result.visuals){await write(dir,item.name,item.data);visuals.push({name:item.name,source:item.source,kind:item.kind,sha256:item.sha256,bytes:item.data.length});}
  const manifest={schema:1,kind:'source-reference',name:path.basename(name),sha256:digest,original,visuals,warnings:result.warnings,authority:'untrusted-reference-not-approval'};
  await json(dir,'manifest.json',manifest);
  return manifest;
 });
}
// Keep private independent-cycle drafts separate by authenticated account and BR.
async function mirrorCycle(root,row,actor,{loadOriginal,canView}={}){
 const s=row?.state;
 if(!s||!actor||!canView?.(s,actor)||!/^BR-DRAFT-[a-f0-9-]{36}$/i.test(s.id)||!Number.isSafeInteger(row.revision)||row.revision<1)return false;
 const scope=['private',sha(String(actor)),'business-requirements',s.id];
 const base=await artifacts.ensure(root),dir=await directory(base,scope);
 return withLock(path.join(dir,'cycle.json'),async()=>{
  const previous=await read(dir,'cycle.json').catch(()=>null);
  if(previous?.revision>row.revision)return false;
  if(previous?.revision===row.revision)return true;
  if(s.source&&typeof loadOriginal==='function'){
   const digest=s.source.checksum,ext=path.extname(s.source.attachment||'');
   if(!/^[a-f0-9]{64}$/.test(digest)||!['.pdf','.docx','.xlsx'].includes(ext))throw Error('Invalid BR source.');
   // A locally mirrored, checksum-verified original is sufficient for the
   // artifact cache. Canonical ownership and source identity are checked by
   // the caller; missing or corrupt local bytes are downloaded again.
   const sourceDir=await directory(base,[...scope,'references','business-analyst',digest]);
   const original=path.join(sourceDir,'source'+ext);
   const info=await stat(original);
   let bytes=null;
   if(info?.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&info.size<=12*1024*1024){
    const local=await fs.readFile(original);
    if(sha(local)===digest)bytes=local;
   }
   bytes||=await loadOriginal(row);
   await saveSource(root,{bytes,name:s.source.name,checksum:digest,scope});
  }
  await json(dir,'cycle.json',{schema:1,id:s.id,revision:row.revision,title:s.title,source:s.source?{name:s.source.name,checksum:s.source.checksum}:null,answers:s.answers,review:s.review,requirements:s.requirements,jiraPlan:s.jiraPlan,publicationJournal:s.publicationJournal,authority:'local-reference-revalidate-live-permission-and-revision'});
  return true;
 });
}
// Remove a source mirror when the canonical source is explicitly deleted.
async function removeSource(root,digest){
 if(!/^[a-f0-9]{64}$/.test(digest))return false;
 const base=await artifacts.ensure(root),parent=await directory(base,['references','business-analyst']),dir=path.join(parent,digest);
 const entry=await stat(dir);
 if(!entry)return false;
 if(!entry.isDirectory()||entry.isSymbolicLink())throw Error('Unsafe source artifact directory.');
 await withLock(path.join(dir,'manifest.json'),async()=>{
  for(const name of await fs.readdir(dir)){
   if(name==='manifest.json.lock')continue;
   if(!validPart(name))throw Error('Unsafe source artifact filename.');
   const file=path.join(dir,name),s=await stat(file);
   if(!s?.isFile()||s.isSymbolicLink()||s.nlink!==1)throw Error('Unsafe source artifact file.');
   await fs.unlink(file);
  }
 });
 await fs.rmdir(dir).catch(e=>{if(e.code!=='ENOENT'&&e.code!=='ENOTEMPTY')throw e;});
 return true;
}
module.exports={saveSource,mirrorCycle,removeSource};
