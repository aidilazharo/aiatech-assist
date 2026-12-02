'use strict';
// Append-only, BR-scoped visual comparison evidence. Only the synthetic
// reference PNG is stored; screenshots of the running application stay in RAM.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const PNG=Buffer.from([137,80,78,71,13,10,26,10]);
const MAX_PNG=8*1024*1024;
function safeId(value,pattern){const s=String(value||'');if(!pattern.test(s))throw Error('Invalid visual evidence identity.');return s;}
async function directory(root,parts){
 let current=await fs.realpath(root);
 for(const part of parts){
  safeId(part,/^[a-zA-Z0-9_-]{1,100}$/);current=path.join(current,part);
  try{await fs.mkdir(current,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  const stat=await fs.lstat(current);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Unsafe visual evidence directory.');
 }
 return current;
}
async function put(file,bytes){
 // Exclusive creation, no overwrites of previous evidence.
 await fs.writeFile(file,bytes,{flag:'wx',mode:0o600});
 return {name:path.basename(file),sha256:sha(bytes),bytes:bytes.length};
}
async function create({root,brId,revision}){
 const br=safeId(brId,/^BR-\d{1,6}$/);
 if(!Number.isSafeInteger(revision)||revision<1)throw Error('Invalid visual evidence revision.');
 const id=crypto.randomUUID(),parts=['unified-artifacts','development',br,'revision-'+revision,'visual-regression',id];
 const dir=await directory(root,parts),checks=[];
 let finished=false;
 return {
  id,relative:parts.join('/'),
  async capture(result,reference){
   if(finished)throw Error('Visual evidence run is already sealed.');
   const ticket=safeId(result.ticket,/^[A-Z][A-Z0-9]{1,19}-[1-9]\d*$/);
   if(!Number.isSafeInteger(result.revision)||result.revision<1||!/^[a-f0-9]{64}$/.test(result.contractSha||''))throw Error('Invalid visual evidence contract.');
   const w=result.viewport?.width,h=result.viewport?.height;
   if(![[1440,900],[768,1024],[390,844]].some(v=>v[0]===w&&v[1]===h))throw Error('Invalid visual evidence viewport.');
   const name=ticket+'-v'+result.revision+'-'+w+'x'+h;
   if(checks.some(x=>x.name===name))throw Error('Duplicate visual evidence comparison.');
   let png=null;
   if(reference!==undefined){
    if(!Buffer.isBuffer(reference)||reference.length<PNG.length||reference.length>MAX_PNG||!reference.subarray(0,PNG.length).equals(PNG)||sha(reference)!==result.baselineSha)throw Error('Invalid synthetic reference screenshot.');
    png=await put(path.join(dir,name+'-reference.png'),reference);
   }
   const entry={name,ticket,revision:result.revision,contractSha:result.contractSha,viewport:{width:w,height:h},status:result.status,reason:String(result.reason||'').slice(0,500),baselineSha:result.baselineSha||null,actualSha:result.actualSha||null,pixels:result.pixels||null,styleDifferences:Array.isArray(result.styleDifferences)?result.styleDifferences.slice(0,50):[],reference:png};
   await put(path.join(dir,name+'.json'),Buffer.from(JSON.stringify(entry,null,2)+'\n'));
   checks.push(entry);
  },
  async seal(result){
   if(finished)throw Error('Visual evidence run is already sealed.');
   finished=true;
   const summary={schema:1,kind:'generated-reference-comparison',id,brId:br,revision,at:new Date().toISOString(),status:result.status,passed:result.passed,reason:String(result.reason||'').slice(0,500),checks};
   const manifest=await put(path.join(dir,'manifest.json'),Buffer.from(JSON.stringify(summary,null,2)+'\n'));
   await require('./project-artifact-content').refreshSafe(root);
   return {id,relative:parts.join('/'),manifestSha:manifest.sha256};
  }
 };
}
module.exports={create};
