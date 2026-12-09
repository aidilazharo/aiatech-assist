'use strict';
// Local-only, isolated from normal development records, Git and project artifact
// publication. One bounded quarantine file per project/BR/criterion/user.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const MAX=3*1024*1024;
const digest=value=>crypto.createHash('sha256').update(value===null?'null:':'text:'+String(value)).digest('hex');
function keyFor(value){return digest(JSON.stringify(value));}
async function open(root,scope,identity){
 if(!scope||!identity)throw Error('Local candidate cache identity is required');
 await fs.mkdir(root,{recursive:true,mode:0o700});
 const base=await fs.realpath(root),dir=path.join(base,'ollama-candidate-cache');
 await fs.mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
 const st=await fs.lstat(dir);
 const actual=await fs.realpath(dir);
 const compare=p=>process.platform==='win32'?p.toLowerCase():p;
 if(!st.isDirectory()||st.isSymbolicLink()||compare(actual)!==compare(dir))throw Error('Unsafe local candidate cache directory');
 const file=path.join(dir,keyFor(scope)+'.json'),id=keyFor(identity);
 const inspect=async()=>{
  const s=await fs.lstat(file).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  if(s&&(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>MAX))throw Error('Unsafe or oversized local candidate cache');
  return s;
 };
 return {digest,
  async load(){
   if(!await inspect())return null;
   let data;try{data=JSON.parse(await fs.readFile(file,'utf8'));}catch{return null;}
   if(data?.version!==1||data.identity!==id||data.checksum!==keyFor(data.state)||!data.state)return null;
   return data.state;
  },
  async save(state){
   await inspect();
   const data=JSON.stringify({version:1,identity:id,state,checksum:keyFor(state)});
   if(Buffer.byteLength(data)>MAX)throw Error('Local candidate cache exceeds safe storage size');
   const tmp=file+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';
   try{await fs.writeFile(tmp,data,{encoding:'utf8',flag:'wx',mode:0o600});await fs.rename(tmp,file);}
   finally{await fs.unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e;});}
  },
  async clear(){if(await inspect())await fs.unlink(file);}
 };
}
module.exports={open,digest,keyFor};
