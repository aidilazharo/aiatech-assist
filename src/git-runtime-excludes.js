'use strict';
// Linked worktrees share local Git exclusions. Tracked source is never hidden.
const fs=require('node:fs/promises'),path=require('node:path');
const rules=['node_modules/','dist/','coverage/','.angular/cache/','.vite/','.next/cache/','.turbo/','.atgv-npm-reuse-*/','*.tsbuildinfo'];
const stat=p=>fs.lstat(p).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
async function ensureRuntimeExcludes(root,git){
 const common=await fs.realpath(await git(root,'rev-parse','--path-format=absolute','--git-common-dir'));
 const parent=path.join(common,'info'),file=path.join(parent,'exclude');
 await fs.mkdir(parent,{recursive:true});
 const dir=await stat(parent);
 if(!dir?.isDirectory()||dir.isSymbolicLink()||path.relative(await fs.realpath(parent),parent))throw Error('Unsafe Git runtime exclusion directory.');
 const st=await stat(file);
 if(st&&(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>1024*1024))throw Error('Unsafe Git runtime exclusion file.');
 const old=st?await fs.readFile(file,'utf8'):'';
 const existing=new Set(old.split(/\r?\n/)),missing=rules.filter(rule=>!existing.has(rule));
 if(missing.length)await fs.appendFile(file,(old&&!old.endsWith('\n')?'\n':'')+'# ATGV generated runtime files (local only)\n'+missing.join('\n')+'\n',{encoding:'utf8',mode:0o600});
 return missing;
}
module.exports={ensureRuntimeExcludes};
