'use strict';
const PRIMARY='https://github.com/aiamalaysia/my-fow-technology-app-techassists-enterprise-skills';
const FALLBACK='https://github.com/aidilazharo/tech-stacks-skills';
const FALLBACK_REPO='aidilazharo/tech-stacks-skills';
// Legacy exported names identify the approved origins, not the attempt order.
const PREFERRED=FALLBACK, ALTERNATE=PRIMARY;
const ALTERNATE_REPO='aiamalaysia/my-fow-technology-app-techassists-enterprise-skills';
function accessFailure(error){
 return [403,404].includes(Number(error?.status||error?.statusCode))||/\bHTTP\s+(?:403|404)\b/i.test(String(error?.message||error));
}
function selectedConfig(saved,normalize){
 if(saved?.repositoryUrl===FALLBACK&&saved.authentication==='public')return normalize({...saved,repositoryUrl:FALLBACK,ref:'main',authentication:'public'});
 if(saved?.repositoryUrl===PRIMARY)return normalize({...saved,repositoryUrl:PRIMARY,ref:'main'});
 return normalize({...saved,repositoryUrl:PREFERRED,ref:'main',authentication:'public'});
}
// Resolve the public upstream first, even when the saved checkout uses the mirror.
// Use only the existing shared GitHub identity for these two approved origins.
async function resolve(config,{tokenFor,remoteVersion,normalize=x=>x,onFallback=()=>{},retryBoth=false,accept=null}){
 const auth=config.authentication==='github'?'github':'token';
 const publicConfig=normalize({...config,repositoryUrl:PREFERRED,ref:'main',authentication:'public'});
 const privateConfig=normalize({...config,repositoryUrl:ALTERNATE,ref:'main',authentication:auth});
 const denied=error=>accessFailure(error)||Number(error?.status||error?.statusCode)===401||/\bHTTP\s+401\b/i.test(String(error?.message||error));
 const rateLimited=error=>/rate.limit|retry.after|too many requests/i.test(String(error?.message||error))||Number(error?.status||error?.statusCode)===429;
 async function attempt(candidate){
  const isPublic=candidate.repositoryUrl===PREFERRED;
  // The public configuration is retained for offline reads; acquire the shared
  // account credential separately so public requests need not be anonymous.
  let raw;
  try{raw=await tokenFor(isPublic?{...candidate,authentication:auth}:candidate);}
  catch(error){if(!isPublic)throw error;raw=[];}
  const tokens=[...new Set((Array.isArray(raw)?raw:[raw]).filter(Boolean))];
  if(isPublic)tokens.push('');
  if(!tokens.length)throw Error('No saved GitHub credential is available.');
  let last;
  for(const token of tokens){
   try{
    const remote=await remoteVersion(candidate,token);
    const expected=isPublic?FALLBACK_REPO:ALTERNATE_REPO;
    if(remote?.repository?.toLowerCase()!==expected||isPublic&&remote.private!==false||!/^[a-f0-9]{40}$/.test(String(remote?.sha||''))||!remote?.version)
     throw Error('Library source identity or commit could not be verified.');
    // Preserve approval for a switch between the two verified origins.
    const result={config:candidate,token,remote,fallback:!isPublic||candidate.repositoryUrl!==config.repositoryUrl};
    if(accept)result.accepted=await accept(result);
    return result;
   }catch(error){
    last=error;
    // Never hammer a rate-limited credential or retry an integrity failure.
    if(rateLimited(error)||!denied(error))throw error;
   }
  }
  throw last;
 }
 try{return await attempt(publicConfig);}
 catch(error){
  if(!retryBoth&&!denied(error))throw error;
  await onFallback();
  try{return await attempt(privateConfig);}
  catch(other){
   if(!retryBoth)throw other;
   throw Error('Both approved Library sources failed. First attempt (aidilazharo): '+safeMessage(error)+'; alternative attempt (aiamalaysia): '+safeMessage(other));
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
module.exports={PRIMARY,FALLBACK,FALLBACK_REPO,PREFERRED,ALTERNATE,accessFailure,selectedConfig,resolve,safeMessage};
