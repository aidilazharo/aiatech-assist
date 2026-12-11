'use strict';
const {requireAncestor}=require('./git-ancestry');
// Publish and verify the exact BR branch before any AI generation is attempted.
async function prepareStageBranch({net,repo,id,approvalSha,stage,check=()=>{},progress=async()=>{}}){
 if(!/^BR-\d{1,6}$/.test(id)||!['pre','initial','full'].includes(stage))throw Error('Invalid BR branch or development stage.');
 check();await progress('analyze','Fetching development branch and verifying approved stack for '+id+'.');
 const development=await net.fetch('development');
 if(!development)throw Error('Project development branch is missing.');
 await requireAncestor(net.git,repo,approvalSha,development,'Approved stack in development branch');
 check();await progress('analyze','Checking GitHub branch '+id+'.');
 let remote=await net.fetch(id);
 if(!remote){
  if(stage!=='pre')throw Error('Complete Pre-development first; GitHub branch '+id+' does not exist.');
  check();await progress('analyze','Creating GitHub branch '+id+' from development.');
  await net.push(id,development,'');
  remote=await net.fetch(id);
  if(remote!==development)throw Error('New BR branch changed before checkout. Retry; no history was overwritten.');
 }
 // BA may have provisioned the BR before the SA approved its stack.
 // A fast-forward is safe only when the remote BR is an ancestor of development.
 const remoteMessage=await net.git(repo,'log','-1','--format=%B',remote);
 if(stage==='pre'&&remote!==development&&!/^ATGV-BR: /m.test(remoteMessage)){
  let behind=false;
  try{await requireAncestor(net.git,repo,remote,development,'BR baseline refresh');behind=true;}
  catch(error){if(error.code!=='ATGV_NOT_ANCESTOR')throw error;}
  if(behind){
   check();await progress('analyze','Fast-forwarding '+id+' to the approved development baseline.');
   await net.push(id,development,remote);remote=await net.fetch(id);
   if(remote!==development)throw Error('BR branch changed during baseline refresh. Retry.');
  }
 }
 await requireAncestor(net.git,repo,approvalSha,remote,'Approved stack in BR branch');
 check();
 if(await net.remote(id)!==remote)throw Error('BR branch changed before checkout. Retry; no history was overwritten.');
 await progress('analyze','GitHub branch '+id+' verified at '+remote.slice(0,12)+'.');
 return {development,remote};
}
module.exports={prepareStageBranch};
