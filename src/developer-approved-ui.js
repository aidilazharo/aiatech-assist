'use strict';
// Trusted host materialization of supported reviewed UI, not model-generated files.
const fs=require('node:fs/promises'),path=require('node:path');
const pipeline=require('./developer-br-pipeline');
const contracts=require('./ux-screen-contract');
const RESERVED=/(?:^|\/)atgv-approved(?:\/|$)/i;
function supported(handoff){return (handoff||[]).filter(x=>x.kind==='ux-ticket'&&x.derivedVisualContract?.kind==='single-field-crud');}
function folder(item){
 const key=require('./developer-task-artifacts').safeKey(item.sourceTicketKey);
 if(!Number.isSafeInteger(item.number)||item.number<1)throw Error('Invalid approved UI revision.');
 return 'src/atgv-approved/'+key.toLowerCase()+'-v'+item.number;
}
function bundle(handoff){
 const files=[];
 for(const item of supported(handoff)){
  const contract=contracts.validate(item.derivedVisualContract,{name:item.screens?.[0]?.name});
  const story=item.sourceStoryKey||item.sourceTicketKey;
  const record={exists:true,status:'approved',key:item.sourceTicketKey,sourceStoryKey:story,revisionNumber:item.number,designFramework:item.designFramework,repositorySource:{hasDesign:true},prototype:{screens:[{name:contract.screen,visualContract:contract}]}};
  const generated=item.frontendSnapshot?require('./ux-approved-snapshot').verify(item.frontendSnapshot,contract,{key:item.sourceTicketKey,storyKey:story,revision:item.number}).generated:require('./ux-frontend-code').generate(record,story);
  for(const [name,content] of Object.entries(generated.files))if(!name.endsWith('.md'))files.push({path:folder(item)+'/'+path.posix.basename(name),content});
 }
 if(new Set(files.map(x=>x.path.toLowerCase())).size!==files.length)throw Error('Conflicting approved UI revisions.');
 return files;
}
function guidance(handoff){
 const rows=supported(handoff);
 if(!rows.length)return '';
 return '\nMANDATORY SHARED FRONTEND: The trusted host installs the approved component files for supported React screens under the actual frontend package root. Do not generate, modify, or delete files in atgv-approved. Import the named ApprovedCrudScreen from its exact Screens.tsx module and mount it in the existing reachable application route with a stable provider implementing list/create/update/remove through actual approved APIs; map IDs and values to strings. Do not render a second independently generated form, use fake data, or change the shared styles. If unsupported or missing, report the failure; do not invent a replacement. Approved modules: '+JSON.stringify(rows.map(x=>({screen:x.derivedVisualContract.screen,path:folder(x)+'/Screens.tsx',sha:x.derivedVisualContract.sha})));
}
async function regular(root,relative){
 const base=await fs.realpath(root);let current=base;
 for(const part of pipeline.safeRelative(relative).split('/')){
  current=path.join(current,part);const stat=await fs.lstat(current).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  if(!stat)return null;if(stat.isSymbolicLink())throw Error('Approved UI path contains a symlink: '+relative);
  if(current!==path.join(base,relative)&&!stat.isDirectory())throw Error('Approved UI parent is not a directory: '+relative);
  if(current===path.join(base,relative)&&!stat.isFile())throw Error('Approved UI source is not a regular file: '+relative);
 }
 return fs.readFile(current,'utf8');
}
async function prepare(root,handoff,roots,savedSources=null){
 let files=bundle(handoff);
 if(savedSources){
  const reused=[];
  for(const item of supported(handoff)){
   const source=savedSources.find(s=>s.key===item.sourceTicketKey&&s.revision===item.number);
   if(!source)throw Error('Approved prototype source missing from project output: '+item.sourceTicketKey);
   for(const expected of files.filter(f=>f.path.startsWith(folder(item)+'/'))){
    const matches=source.files.filter(f=>path.posix.basename(f.path)===path.posix.basename(expected.path));
    if(matches.length!==1||matches[0].content!==expected.content)throw Error('Approved prototype source differs from reviewed component: '+expected.path);
    reused.push({path:expected.path,content:matches[0].content});
   }
  }
  files=reused;
 }
 if(!files.length||!roots.length)return [];
 if(roots.length!==1)throw Error('Approved shared UI requires one verified React frontend package. Reconcile multiple frontend roots before development.');
 const prefix=roots[0]?roots[0]+'/':'';
 const missing=[];
 for(const f of files){const relative=prefix+f.path,old=await regular(root,relative);if(old===null)missing.push({...f,path:relative});else if(old!==f.content)throw Error('Approved shared UI source changed: '+relative+'. Regenerate/reapprove or restore the design before development.');}
 if(missing.length)await pipeline.writeGenerated(root,missing);
 return files.map(f=>prefix+f.path);
}
async function inspect(root,handoff,sources){
 const files=bundle(handoff),issues=[];
 if(!files.length)return {required:false,issues,source:[]};
 for(const f of files){try{if(await regular(root,f.path)!==f.content)issues.push('Missing or modified approved UI source: '+f.path);}catch(e){issues.push(e.message);}}
 const code=sources.filter(f=>!RESERVED.test(f.path)).map(f=>({...f,content:f.content.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm,' ')}));
 // Conservative import graph from known browser entry points. A disconnected
 // module with the right import and JSX is not integration evidence.
 const byPath=new Map(code.map(f=>[f.path,f]));
 const entry=/^src\/(?:main|index)\.[cm]?[jt]sx?$/;
 const seen=new Set(),queue=code.filter(f=>entry.test(f.path)).map(f=>f.path);
 while(queue.length){
  const name=queue.shift();if(seen.has(name))continue;seen.add(name);
  const file=byPath.get(name);if(!file)continue;
  for(const m of file.content.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"](\.[^'"]+)['"]/g)){
   const base=path.posix.normalize(path.posix.join(path.posix.dirname(name),m[1]));
   const bare=base.replace(/\.[cm]?[jt]sx?$/,'');
   for(const candidate of [base,...['.tsx','.ts','.jsx','.js','.mts','.mjs'].map(x=>bare+x),...['.tsx','.ts','.jsx','.js'].map(x=>base+'/index'+x)])if(byPath.has(candidate)&&!seen.has(candidate))queue.push(candidate);
  }
 }
 const reachable=code.filter(f=>seen.has(f.path));
 for(const item of supported(handoff)){
  const expected=folder(item)+'/Screens';
  const linked=reachable.some(f=>{
   // Named import and JSX usage must occur in the same real app module.
   for(const m of f.content.matchAll(/import\s*\{\s*([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)){
    const spec=m[2];if(!spec.startsWith('.'))continue;
    const resolved=path.posix.normalize(path.posix.join(path.posix.dirname(f.path),spec)).replace(/\.(?:tsx|ts|jsx|js)$/,'');
    if(resolved!==expected)continue;
    const entry=m[1].split(',').map(x=>x.trim()).find(x=>/^ApprovedCrudScreen(?:\s+as\s+\w+)?$/.test(x));
    if(!entry)continue;
    const name=entry.split(/\s+as\s+/).at(-1);
    if(new RegExp('<'+name+'\\b[^>]*\\bprovider\\s*=').test(f.content))return true;
   }return false;
  });
  if(!linked)issues.push('Approved shared screen '+item.derivedVisualContract.screen+' must be imported from '+expected+' and mounted with a live provider in the application.');
 }
 return {required:true,issues,source:files.filter(x=>/\.(?:js|tsx|css)$/.test(x.path)).map(x=>x.content),screens:supported(handoff).map(x=>x.derivedVisualContract.screen)};
}
module.exports={RESERVED,supported,folder,bundle,guidance,prepare,inspect};
