'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
function walk(dir){
 const result=[];
 for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
  const full=path.join(dir,entry.name);
  if(entry.isSymbolicLink())throw Error('Unexpected symlink in VSIX runtime: '+full);
  if(entry.isDirectory())result.push(...walk(full));
  else if(entry.isFile()&&!['README.md','CHANGELOG.md','.DS_Store'].includes(entry.name))result.push(full);
 }
 return result;
}
function verify(sourceRoot,packageRoot){
 const src=walk(path.join(sourceRoot,'src'));
 const installed=walk(path.join(packageRoot,'src'));
 for(const original of src){
  const relative=path.relative(sourceRoot,original),packaged=path.join(packageRoot,relative);
  if(relative.split(path.sep).join('/')==='src/repo-sync-workspace.js')continue;
  if(!fs.existsSync(packaged)||!fs.statSync(packaged).isFile())throw Error('VSIX runtime file missing: '+relative);
 }
 for(const file of installed.filter(file=>file.endsWith('.js'))){
  const resolver=createRequire(file),relative=path.relative(packageRoot,file);
  for(const match of fs.readFileSync(file,'utf8').matchAll(/\brequire\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)){
   let resolved;
   try{resolved=resolver.resolve(match[1]);}catch{throw Error('VSIX runtime dependency missing: '+relative+' -> '+match[1]);}
   const within=path.relative(packageRoot,resolved);
   if(within==='..'||within.startsWith('..'+path.sep)||path.isAbsolute(within))throw Error('VSIX dependency escapes package: '+relative+' -> '+match[1]);
  }
 }
 return installed.length;
}
module.exports={verify};
