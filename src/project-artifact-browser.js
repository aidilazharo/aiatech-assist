'use strict';
// Read-only artifact inventory. Account-private drafts are intentionally excluded.
const fs=require('node:fs/promises'),p=require('node:path');
const artifacts=require('./project-artifacts');
const ROOTS=new Set(['references','generated','evidence','content','roles','context','logs']);
const TEXT=new Set(['.txt','.md','.rst','.mdx','.json','.jsonl','.xml','.yaml','.yml','.csv','.html','.htm','.css','.js','.jsx','.ts','.tsx','.mjs','.cjs','.svg','.mmd','.drawio','.puml','.mermaid','.plantuml','.sql','.py','.java','.cs','.kt','.swift','.vue']);
const IMAGE=new Map([['.png','image/png'],['.jpg','image/jpeg'],['.jpeg','image/jpeg'],['.gif','image/gif'],['.webp','image/webp'],['.bmp','image/bmp']]);
const BINARY=new Set(['.pdf','.docx','.doc','.xlsx','.xls','.pptx','.ppt','.odt','.ods','.odp','.tif','.tiff','.emf','.wmf']);
const MAX_ROWS=5000,MAX_TEXT=256*1024,MAX_IMAGE=5*1024*1024;
const stat=x=>fs.lstat(x).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
const safePart=x=>typeof x==='string'&&x.length<=240&&!/[\x00-\x1f\\/:]/.test(x)&&!x.startsWith('.')&&!/^(?:credentials?|secrets?|tokens?|passwords?|auth(?:entication)?)(?:[._-]|$)/i.test(x)&&!x.endsWith('.lock')&&!x.endsWith('.tmp');
// Only supported, inert document and image types are visible.
function allowed(name){const ext=p.extname(name).toLowerCase();return TEXT.has(ext)||IMAGE.has(ext)||BINARY.has(ext);}
function parts(relative){
 const a=String(relative||'').split('/');
 if(a.length<2||a.length>24||!ROOTS.has(a[0])||!a.every(safePart)||!allowed(a.at(-1)))throw Error('Invalid artifact path.');
 if(a[0]==='content'&&a[1]!=='current')throw Error('Only the current artifact snapshot is available.');
 return a;
}
async function baseFor(root){
 const resolved=p.resolve(root),actual=await fs.realpath(resolved);
 if(p.relative(resolved,actual)!=='')throw Error('Unsafe project directory.');
 return artifacts.ensure(resolved);
}
async function resolve(root,relative){
 const base=await baseFor(root),a=parts(relative);let file=base,s;
 for(let i=0;i<a.length;i++){
  file=p.join(file,a[i]);s=await stat(file);
  if(!s||s.isSymbolicLink()||(i<a.length-1?!s.isDirectory():!s.isFile()||s.nlink!==1))throw Error('Artifact is unavailable or unsafe.');
 }
 const actual=await fs.realpath(file);
 if(p.relative(file,actual)!=='')throw Error('Unsafe artifact path.');
 return {file,stat:s};
}
function category(relative){
 const a=relative.split('/');
 if(a[0]==='content'&&a[1]==='current')return a[2]==='references'?'Reference':'Generated';
 return {references:'Reference',generated:'Generated',evidence:'Evidence',roles:'Role artifact',context:'Context',logs:'Diagnostics'}[a[0]]||'Artifact';
}
async function list(root){
 const base=await baseFor(root),rows=[];let scanned=0,truncated=false;
 async function walk(folder,relative,depth=0){
  if(depth>22){truncated=true;return;}
  for(const e of (await fs.readdir(folder,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
   if(++scanned>30000||rows.length>=MAX_ROWS){truncated=true;return;}
   if(!safePart(e.name)||e.isSymbolicLink())continue;
   if(relative==='content'&&e.name!=='current')continue;
   const rel=relative+'/'+e.name,file=p.join(folder,e.name),s=await stat(file);
   if(!s||s.isSymbolicLink())continue;
   if(s.isDirectory())await walk(file,rel,depth+1);
   else if(s.isFile()&&s.nlink===1&&allowed(e.name))rows.push({path:rel,name:e.name,category:category(rel),bytes:s.size,modified:s.mtime.toISOString(),extension:p.extname(e.name).toLowerCase()});
   if(truncated&&scanned>30000||rows.length>=MAX_ROWS)return;
  }
 }
 for(const name of ROOTS){const folder=p.join(base,name),s=await stat(folder);if(s?.isDirectory()&&!s.isSymbolicLink())await walk(folder,name);}
 return {rows,truncated};
}
async function preview(root,relative){
 const {file,stat:s}=await resolve(root,relative),ext=p.extname(file).toLowerCase();
 if(TEXT.has(ext)){
  const f=await fs.open(file,'r');
  try{const check=await f.stat();if(!check.isFile()||check.ino!==s.ino||check.dev!==s.dev||check.nlink!==1)throw Error('Artifact changed before preview.');const bytes=Buffer.alloc(Math.min(check.size,MAX_TEXT));const {bytesRead}=await f.read(bytes,0,bytes.length,0);return {kind:'text',text:bytes.subarray(0,bytesRead).toString('utf8'),truncated:check.size>MAX_TEXT};}finally{await f.close();}
 }
 if(IMAGE.has(ext)&&s.size<=MAX_IMAGE){
  const f=await fs.open(file,'r');
  try{const check=await f.stat();if(!check.isFile()||check.ino!==s.ino||check.dev!==s.dev||check.nlink!==1||check.size>MAX_IMAGE)throw Error('Artifact changed before preview.');const bytes=await f.readFile();return {kind:'image',data:'data:'+IMAGE.get(ext)+';base64,'+bytes.toString('base64')};}finally{await f.close();}
 }
 return {kind:'file',message:IMAGE.has(ext)?'This image exceeds the 5 MB preview limit.':'In-app preview is not supported for this file format.'};
}
async function thumbnail(root,relative){
 if(!IMAGE.has(p.extname(String(relative||'')).toLowerCase()))throw Error('Only supported raster images can be previewed as thumbnails.');
 return preview(root,relative);
}
module.exports={list,resolve,preview,thumbnail};
