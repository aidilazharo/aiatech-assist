'use strict';
// A dry-run probes Git receive-pack without mutating remote refs. It cannot
// prove that server-side rules, upload size or proxy POST filters will accept
// the actual pack. Never bypass TLS, repository authorization or branch rules.
const LIMIT=100*1024*1024;
const forbidden=error=>/\b(?:HTTP(?:\/[0-9.]+)?\s*(?:error\s*)?403|returned error:\s*403|HTTP code\s*403|HTTP status\s*403)\b/i.test(String(error?.message||error));
const http2=error=>/\bHTTP\/2\b|\bcurl\s+92\b|\bHTTP2\b/i.test(String(error?.message||error));
function explain(error,phase='push'){
 const raw=String(error?.message||error);
 if(forbidden(error))return Object.assign(Error('Destination Git '+phase+' refused (HTTP 403). Verify Destination PAT Contents: Read and write, repository access, organization approval/SSO and IP restrictions. Ask your administrator to verify the corporate proxy permits Git HTTPS receive-pack uploads. A successful REST connection test or dry-run does not prove an actual upload is authorized. Replace the saved Destination PAT if necessary, then Resume. Original Git error: '+raw),{code:'ATGV_DESTINATION_HTTP_403'});
 if(/(?:GH006|GH013|protected branch|repository rule|pre-receive hook declined)/i.test(raw))return Object.assign(Error('Destination branch policy rejected the '+phase+'. Check GitHub rulesets, branch protection and required approvals. No policy bypass attempted. Original Git error: '+raw),{code:'ATGV_DESTINATION_BRANCH_POLICY'});
 if(/(?:GH001|large files detected|file size limit|exceeds.*100.*MB)/i.test(raw))return Error('Destination rejected a large Git file. Use an approved Git LFS migration or exclude the file explicitly. Original Git error: '+raw);
 if(/(?:pack exceeds|maximum allowed size|HTTP\s*413|returned error:\s*413)/i.test(raw))return Error('Destination/proxy rejected the upload size. GitHub limits a single push to 2 GiB; a proxy may impose a lower limit. Original Git error: '+raw);
 return error instanceof Error?error:Error(raw);
}
function inventory(raw,previous=new Set()){
 let bytes=0,largest=0,count=0;const seen=new Set(previous);
 for(const row of String(raw||'').split('\0').filter(Boolean)){
  const m=/^(\d+) (blob|commit|tree) ([a-f0-9]{40})\s+(\d+|-)\t([\s\S]+)$/.exec(row);
  if(!m)throw Error('Invalid destination tree size inventory.');
  if(m[2]!=='blob'||seen.has(m[3]))continue;
  seen.add(m[3]);const size=Number(m[4]);
  if(!Number.isSafeInteger(size)||size<0)throw Error('Invalid Git blob size.');
  if(size>LIMIT)throw Error('File exceeds GitHub regular Git limit of 100 MiB: '+m[5]+' ('+size+' bytes). Use approved Git LFS or remove it from the source transfer.');
  count++;bytes+=size;largest=Math.max(largest,size);
 }
 return {bytes,largest,count};
}
async function checkSizes(git,tree,parent,log=async()=>{}){
 const prior=new Set();
 if(parent){
  for(const row of String(await git(['ls-tree','-r','-z',parent])).split('\0').filter(Boolean)){
   const m=/^\d+ (?:blob|commit|tree) ([a-f0-9]{40})\t/.exec(row);
   if(!m)throw Error('Invalid destination baseline size inventory.');
   prior.add(m[1]);
  }
 }
 const result=inventory(await git(['ls-tree','-r','-l','-z',tree]),prior);
 await log('Destination upload estimate: '+result.count+' distinct new/changed blobs, '+(result.bytes/1048576).toFixed(2)+' MiB uncompressed, largest '+(result.largest/1048576).toFixed(2)+' MiB. Actual compressed Git pack size may differ.');
 if(result.bytes>=2*1024*1024*1024)await log('WARNING: Uncompressed changed blobs exceed 2 GiB; actual compressed upload may exceed GitHub or proxy limits.');
 return result;
}
async function publish({git,args,readRemote,expected,commit,log=async()=>{},check=()=>{}}){
 if(args[0]!=='push'||args.includes('--force')||args.includes('-f'))throw Error('Unsafe destination push options.');
 let compat=false;
 const run=async(dry=false)=>git([...(compat?['-c','http.version=HTTP/1.1']:[]),'push',...(dry?['--dry-run']:[]),...args.slice(1)]);
 const current=async()=>readRemote?await readRemote():undefined;
 const verifyBefore=async()=>{check();if(readRemote&&await current()!==expected)throw Error('Destination branch changed before push; resume to refresh.');};
 await verifyBefore();
 try{await run(true);}
 catch(error){
  if(forbidden(error)||!http2(error))throw explain(error,'dry-run');
  compat=true;await log('Git HTTP/2 negotiation failed; retrying dry-run with HTTP/1.1 (TLS verification unchanged).');
  await verifyBefore();try{await run(true);}catch(e){throw explain(e,'dry-run');}
 }
 await log('Destination Git push dry-run passed; server upload and branch policy still require actual push verification.');
 await verifyBefore();
 try{await run();}
 catch(error){
  // A lost response can occur after a successful ref update.
  if(readRemote){
   let remote;try{remote=await current();}catch{}
   if(remote===commit){await log('Push response lost but exact destination commit is already present.');return;}
   if(remote!==undefined&&remote!==expected)throw Error('Destination branch advanced during push. Remote history preserved; resume.');
   if(!forbidden(error)&&!compat&&http2(error)&&remote===expected){
    compat=true;await log('Retrying HTTP/2 transport error once using HTTP/1.1. TLS verification unchanged.');
    await verifyBefore();try{await run(true);await verifyBefore();await run();return;}catch(e){if(await current().catch(()=>undefined)===commit)return;throw explain(e);}
   }
  }
  throw explain(error);
 }
}
module.exports={forbidden,explain,inventory,checkSizes,publish};
