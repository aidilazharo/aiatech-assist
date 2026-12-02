'use strict';
// Preserve source visuals as inert, local reference data, never as approval or executable content.
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const {zipEntries}=require('./docx-extractor');
const MAX=12*1024*1024,MAX_VISUALS=100;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const imageExtensions=new Set(['.png','.jpg','.jpeg','.gif','.webp','.bmp','.tif','.tiff','.svg','.emf','.wmf']);
const validName=name=>/^[A-Za-z0-9][A-Za-z0-9_.-]{0,179}$/.test(name);
// Extract embedded Office media and render bounded PDF pages when Poppler is available.
async function extract(bytes,extension,{execute=run}={}){
 if(!Buffer.isBuffer(bytes)||bytes.length>MAX)throw Error('Source exceeds visual extraction limit.');
 const visuals=[],warnings=[];let total=0;
 const add=(name,data,source,kind)=>{
  if(!validName(name)||!Buffer.isBuffer(data)||!data.length||data.length>MAX||visuals.length>=MAX_VISUALS||total+data.length>40*1024*1024)return false;
  total+=data.length;visuals.push({name,data,source,kind,sha256:sha(data)});return true;
 };
 const ext=String(extension).toLowerCase();
 if(ext==='.docx'||ext==='.xlsx'){
  const reader=zipEntries(bytes),prefix=ext==='.docx'?'word/':'xl/';
  for(const name of reader.names().sort()){
   if(!name.startsWith(prefix+'media/')&&!name.startsWith(prefix+'diagrams/')&&!name.startsWith(prefix+'drawings/'))continue;
   if(name.endsWith('/')||name.includes('..')||name.includes('\\'))continue;
   const suffix=path.extname(name).toLowerCase();
   if(!imageExtensions.has(suffix)&&suffix!=='.xml')continue;
   try{
    const data=reader(name,true,true);
    const output=String(visuals.length+1).padStart(3,'0')+'-'+path.basename(name).replace(/[^a-zA-Z0-9_.-]/g,'-').slice(-120);
    if(!add(output,data,name,suffix==='.xml'?'diagram-structure':'embedded-visual'))warnings.push('Visual extraction limit reached.');
   }catch{warnings.push('An embedded Office visual exceeded the supported ZIP extraction limit.');}
  }
 }else if(ext==='.pdf'){
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-source-visual-'));
  try{
   const input=path.join(folder,'source.pdf');await fs.writeFile(input,bytes,{flag:'wx',mode:0o600});
   // A page preview preserves vector flowcharts and drawings as well as raster content.
   try{
    await execute('pdftoppm',['-f','1','-l','30','-scale-to','1200','-png',input,path.join(folder,'page')],{timeout:45000,maxBuffer:256*1024,windowsHide:true});
    for(const name of (await fs.readdir(folder)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))){
     if(!/^page-\d+\.png$/.test(name))continue;
     const file=path.join(folder,name),st=await fs.lstat(file);
     if(!st.isFile()||st.isSymbolicLink()||st.size>MAX)continue;
     if(!add(name,await fs.readFile(file),'PDF page '+Number(name.match(/\d+/)[0]),'page-preview'))warnings.push('Visual extraction limit reached.');
    }
    if(visuals.length===30)warnings.push('PDF page previews limited to the first 30 pages; original PDF retained.');
   }catch{warnings.push('PDF page rendering unavailable or failed. Install Poppler (pdftoppm) to extract page previews; original PDF retained.');}
  }finally{await fs.rm(folder,{recursive:true,force:true});}
 }
 return {visuals,warnings};
}
module.exports={extract};
