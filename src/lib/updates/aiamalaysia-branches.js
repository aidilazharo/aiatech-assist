'use strict';
// Only these two approved corporate distribution repositories use two branches.
const {compareVersions}=require('../../library-semver');
const REPOSITORIES=Object.freeze(['aiamalaysia/my-fow-technology-app-techassists-dev-sdlc','aiamalaysia/my-fow-technology-app-techassists-enterprise-skills']);
const branches=repository=>REPOSITORIES.includes(String(repository||'').toLowerCase())?['main','development']:['main'];
const allowed=(repository,ref)=>branches(repository).includes(ref);
const timestamp=row=>Date.parse(row?.committedAt)||0;
function newest(rows){
 return [...rows].sort((a,b)=>compareVersions(b.version,a.version)||timestamp(b)-timestamp(a)||Number(b.ref==='main')-Number(a.ref==='main'))[0]||null;
}
// Fetch both branch heads independently. Missing/private branches do not hide
// the accessible branch or the existing checksum-verified release channel.
async function inspect(repository,request){
 if(!REPOSITORIES.includes(repository))return {branches:[],warnings:[]};
 const root='https://api.github.com/repos/'+repository;
 const json=async url=>JSON.parse((await request(url,{maxBytes:1024*1024})).toString('utf8'));
 const read=async(name,sha,limit)=>{
  const item=await json(root+'/contents/'+name+'?ref='+sha);
  if(item?.type!=='file'||item.encoding!=='base64'||typeof item.content!=='string')throw Error('Invalid branch version file.');
  const bytes=Buffer.from(item.content.replace(/\s/g,''),'base64');
  if(bytes.length>limit)throw Error('Branch version file too large.');
  return bytes.toString('utf8').trim();
 };
 const refs=branches(repository);
 const results=await Promise.allSettled(refs.map(async ref=>{
  const commit=await json(root+'/commits/'+ref),sha=String(commit?.sha||'');
  if(!/^[a-f0-9]{40}$/.test(sha))throw Error('Invalid branch commit.');
  let version;
  if(repository===REPOSITORIES[0]){
   const manifest=JSON.parse(await read('package.json',sha,262144));
   if(manifest.name!=='atgv-aiatech-assist')throw Error('Unexpected extension identity.');
   version=manifest.version;
  }else{
   version=await read('VERSION',sha,128);
   const manifest=JSON.parse(await read('catalog.json',sha,32768));
   if(manifest.schema!==1||manifest.version!==version)throw Error('Library version declarations disagree.');
  }
  if(typeof version!=='string')throw Error('Missing branch version.');
  compareVersions(version,version);
  return {repository,ref,sha,version,committedAt:commit.commit?.committer?.date||''};
 }));
 return {branches:results.flatMap(r=>r.status==='fulfilled'?[r.value]:[]),warnings:results.flatMap((r,i)=>r.status==='rejected'?['AIA '+refs[i]+' version check unavailable.']:[])};
}
// Source versions are informational until a valid release package exists.
// Never install arbitrary branch files as an Extension update.
function annotate(result,checked){
 const branch=newest(checked.branches);
 if(!branch)return {...result,branchVersions:checked.branches,branchWarnings:checked.warnings};
 const latest=result.latest;
 if(!latest||compareVersions(branch.version,latest.version)>0)return {...result,release:null,latest:{version:branch.version,tag:'',url:'https://github.com/'+branch.repository+'/tree/'+branch.ref,repository:branch.repository,publishedAt:branch.committedAt,installable:false,ref:branch.ref,sha:branch.sha},branchVersions:checked.branches,branchWarnings:[...checked.warnings,'Newer AIA branch source has no matching verified release package.']};
 return {...result,branchVersions:checked.branches,branchWarnings:checked.warnings};
}
module.exports={REPOSITORIES,branches,allowed,newest,inspect,annotate};
