'use strict';
const PRIMARY='https://github.com/aiamalaysia/my-fow-technology-app-techassists-enterprise-skills';
const FALLBACK='https://github.com/aidilazharo/tech-stacks-skills';
const FALLBACK_REPO='aidilazharo/tech-stacks-skills';
function accessFailure(error){
 return [403,404].includes(Number(error?.status||error?.statusCode))||/\bHTTP\s+(?:403|404)\b/i.test(String(error?.message||error));
}
function selectedConfig(saved,normalize){
 if(saved?.repositoryUrl===FALLBACK&&saved.authentication==='public')return normalize({...saved,repositoryUrl:FALLBACK,ref:'main',authentication:'public'});
 return normalize({...saved,repositoryUrl:PRIMARY,ref:'main'});
}
// Explicit user retries try both approved sources, including missing credentials.
async function resolve(config,{tokenFor,remoteVersion,normalize=x=>x,onFallback=()=>{},retryBoth=false,accept=null}){
 const publicConfig=normalize({...config,repositoryUrl:FALLBACK,ref:'main',authentication:'public'});
 const privateConfig=normalize({...config,repositoryUrl:PRIMARY,ref:'main',authentication:config.repositoryUrl===PRIMARY&&config.authentication!=='public'?config.authentication:'token'});
 const primary=config.repositoryUrl===FALLBACK?publicConfig:privateConfig;
 const secondary=primary.repositoryUrl===PRIMARY?publicConfig:privateConfig;
 async function attempt(candidate){
  const raw=candidate.repositoryUrl===FALLBACK?'':await tokenFor(candidate);
  const tokens=Array.isArray(raw)?[...new Set(raw)]:[raw];
  if(!tokens.length)throw Error('No saved GitHub credential is available.');
  let last;
  for(const token of tokens){
   try{
    const remote=await remoteVersion(candidate,token);
    if(candidate.repositoryUrl===FALLBACK&&(remote?.repository?.toLowerCase()!==FALLBACK_REPO||remote.private!==false||!/^[a-f0-9]{40}$/.test(String(remote.sha||''))||!remote.version))
     throw Error('Alternative Library source could not be verified.');
    const result={config:candidate,token,remote,fallback:candidate.repositoryUrl===FALLBACK};
    if(accept)result.accepted=await accept(result);
    return result;
   }catch(error){
    last=error;
    if(!accessFailure(error)&&Number(error?.status||error?.statusCode)!==401&&!/\bHTTP\s+401\b/i.test(String(error?.message||error)))throw error;
   }
  }
  throw last;
 }
 try{return await attempt(primary);}
 catch(error){
  if(!retryBoth&&(primary.repositoryUrl!==PRIMARY||!accessFailure(error)))throw error;
  await onFallback();
  try{return await attempt(secondary);}
  catch(other){
   if(!retryBoth)throw other;
   throw Error('Both approved Library sources failed. First attempt: '+safeMessage(error)+'; alternative attempt: '+safeMessage(other));
  }
 }
}
function safeMessage(error){
 return String(error?.message||error||'Unknown error')
  .replace(/https?:\/\/[^\s<>"']+/gi,'[update source]')
  // Keep allowlisted public GitHub hostnames for useful network diagnostics.
  .replace(/(?:\/repos\/)?(?:aidilazharo|aiamalaysia)\/[A-Za-z0-9_.-]+(?:\/[^\s<>"']*)?/gi,'[update source]')
  .slice(0,600);
}
module.exports={PRIMARY,FALLBACK,FALLBACK_REPO,accessFailure,selectedConfig,resolve,safeMessage};
