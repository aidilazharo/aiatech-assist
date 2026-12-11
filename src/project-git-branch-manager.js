'use strict';
// Project-scoped GitHub ref provisioning; deliberately independent of AI and local checkout.
const SHA=/^[0-9a-f]{40}$/i,BR=/^BR-\d{1,6}$/;
function validSha(value){if(!SHA.test(String(value||'')))throw Error('Invalid Git commit identity.');return value;}
function branchName(value){if(typeof value!=='string'||!value||value.startsWith('/')||value.endsWith('/')||value.includes('..')||value.includes('@{')||/[~^:?*\[\]\\\x00-\x20\x7f]/.test(value)||value.split('/').some(x=>!x||x.startsWith('.')||x.endsWith('.')||x.endsWith('.lock')))throw Error('Invalid Git branch name.');return value;}
function createManager({api,owner,name,check=()=>{}}){
 const call=async(...args)=>{check();const result=await api(...args);check();return result;};
 let repository;
 async function verify(){
  const data=await call('');
  if(String(data?.full_name||'').toLowerCase()!==(owner+'/'+name).toLowerCase()||data.archived||data.disabled||data.permissions?.pull!==true)throw Error('Configured GitHub repository identity or read permission could not be verified.');
  repository=data;return data;
 }
 async function read(branch){
  branchName(branch);const ref='refs/heads/'+branch;
  const rows=await call('/git/matching-refs/heads/'+branch.split('/').map(encodeURIComponent).join('/'));
  if(!Array.isArray(rows))throw Error('GitHub branch inventory could not be verified.');
  const matches=rows.filter(x=>x.ref===ref);
  if(matches.length>1)throw Error('Ambiguous GitHub branch identity.');
  if(!matches.length)return '';
  if(matches[0].object?.type!=='commit')throw Error('GitHub branch does not reference a commit.');
  return validSha(matches[0].object.sha);
 }
 async function ensure(branch,base){
  const existing=await read(branch);if(existing)return {branch,sha:existing,created:false};
  if(repository?.permissions?.push!==true)throw Error('GitHub write permission is required to create '+branch+'.');
  const sha=validSha(base);
  try{await call('/git/refs','POST',{ref:'refs/heads/'+branch,sha});}
  catch(error){check();const concurrent=await read(branch);if(concurrent)return {branch,sha:concurrent,created:false};throw Error('Could not create '+branch+'. Check GitHub write permission and branch rules.');}
  const actual=await read(branch);if(!actual)throw Error('GitHub branch creation could not be verified: '+branch);
  return {branch,sha:actual,created:true};
 }
 async function development(){
  const data=repository||await verify();const existing=await read('development');
  if(existing)return {branch:'development',sha:existing,created:false};
  const initial=await read(branchName(data.default_branch));
  if(!initial)throw Error('Project Git repository has no default-branch commit. Initialize it before provisioning branches.');
  return ensure('development',initial);
 }
 async function br(id){
  if(!BR.test(String(id||'')))throw Error('Invalid Business Requirement branch.');
  const dev=await development();return ensure(id,dev.sha);
 }
 return {verify,read,development,br};
}
module.exports={createManager};
