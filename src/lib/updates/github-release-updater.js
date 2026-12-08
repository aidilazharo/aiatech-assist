'use strict';
/**
 * Trusted ATGV extension updater. Catalog changes are managed separately by
 * github-sdlc-catalog; no executable code is loaded from a remote catalog.
 */
const https=require('node:https');
const crypto=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const {URL}=require('node:url');
const buildIdentity=require('./extension-build-identity');
const network=require('./release-network');
const aiaBranches=require('./aiamalaysia-branches');

const REPO='aiamalaysia/my-fow-technology-app-techassists-dev-sdlc';
// Fixed release sources; never derive these from the project or logged-in owner.
const RELEASE_REPOSITORIES=Object.freeze(['aidilazharo/aiatech-assist',REPO]);
const DEFAULT_RELEASE_URL=`https://github.com/${REPO}/releases`;
const API=`https://api.github.com/repos/${REPO}/releases?per_page=30`;
const PINNED_RELEASE_URL=`https://github.com/${REPO}/releases/latest`;
/** Accept only a GitHub repository or its Releases landing URL, never an arbitrary API endpoint. */
function parseRepositoryUrl(input=DEFAULT_RELEASE_URL){
 if(typeof input!=='string'||input.length>300)throw Error('Enter a valid GitHub repository Releases URL.');
 let url;try{url=new URL(input.trim());}catch{throw Error('Enter a valid GitHub repository Releases URL.');}
 if(url.protocol!=='https:'||url.hostname!=='github.com'||url.username||url.password||url.port||url.search||url.hash){
  throw Error('Release URL must use https://github.com without credentials, ports or query parameters.');
 }
 const match=/^\/([a-zA-Z0-9-]{1,39})\/([a-zA-Z0-9_.-]{1,100})(?:\/releases(\/latest)?)?\/?$/.exec(url.pathname);
 if(!match||match[2]==='.'||match[2]==='..'||match[2].endsWith('.git')){
  throw Error('Use https://github.com/OWNER/REPOSITORY/releases.');
 }
 const repository=match[1]+'/'+match[2];
 const latest=match[3]==='/latest';
 return {repository,url:`https://github.com/${repository}/releases${latest?'/latest':''}`,api:`https://api.github.com/repos/${repository}/releases${latest?'/latest':'?per_page=30'}`,listApi:`https://api.github.com/repos/${repository}/releases?per_page=30`};
}
/** Derive trusted GitHub Releases URLs only from repository metadata. */
function releaseUrlForRepository(repositoryUrl){
 if(typeof repositoryUrl!=='string'||!repositoryUrl.trim())throw Error('GitHub repository source is unavailable.');
 return parseRepositoryUrl(repositoryUrl.trim().replace(/\.git$/i,'')).url;
}
const MAX_JSON=1024*1024,MAX_ASSET=80*1024*1024;
function parseVersion(value){
 const match=/^v?(\d+)\.(\d+)\.(\d+)(?:-(?:build|package-build)\.(\d+)|-local\.[a-f0-9]{7,40})?$/.exec(String(value||'').trim());
 return match?match.slice(1).map(n=>Number(n||0)):null;
}
function compareVersion(a,b){
 const aa=parseVersion(a),bb=parseVersion(b);if(!aa||!bb)return null;
 for(let i=0;i<3;i++){if(aa[i]!==bb[i])return aa[i]>bb[i]?1:-1;}return 0;
}
function validAsset(asset,name,repository=REPO){
 return asset&&asset.name===name&&Number.isSafeInteger(asset.size)&&asset.size>0&&asset.size<=MAX_ASSET&&
    typeof asset.url==='string'&&new URL(asset.url).hostname==='api.github.com'&&
    asset.url.startsWith(`https://api.github.com/repos/${repository}/releases/assets/`);
}
// A local commit-tagged build can be newer than a numbered CI build. Prefer
// actual asset update/publication timestamps; use numeric tags only as fallback.
function releaseTime(row){
 const asset=(row?.assets||[]).find(a=>/^atgv-aiatech-assist-.*\.vsix$/.test(a.name||''));
 return Math.max(Date.parse(row?.published_at)||0,Date.parse(asset?.updated_at)||0,Date.parse(asset?.created_at)||0);
}
function selectRelease(releases,currentVersion,repositoryUrl=DEFAULT_RELEASE_URL,{includeCurrent=false}={}){
 const {repository,url:releaseUrl}=parseRepositoryUrl(repositoryUrl);
 if(!Array.isArray(releases))throw Error('Invalid GitHub Releases response.');
 const candidates=releases.filter(r=>r&&!r.draft&&parseVersion(r.tag_name)&&(includeCurrent||compareVersion(r.tag_name,currentVersion)>0))
  .filter(r=>typeof r.html_url==='string'&&r.html_url.startsWith(`https://github.com/${repository}/releases/tag/`))
  .sort((a,b)=>{
   const x=parseVersion(a.tag_name),y=parseVersion(b.tag_name);
   for(let i=0;i<3;i++)if(x[i]!==y[i])return y[i]-x[i];
   const stamp=releaseTime(b)-releaseTime(a);
   return stamp||y[3]-x[3];
  });
 for(const release of candidates){
  const version=parseVersion(release.tag_name).slice(0,3).join('.');
  const name=`atgv-aiatech-assist-${version}.vsix`;
  const asset=(release.assets||[]).find(a=>validAsset(a,name,repository));
  const checksum=(release.assets||[]).find(a=>validAsset(a,'vsix.sha256',repository));
  if(asset&&(checksum||/^sha256:[a-f0-9]{64}$/.test(String(asset.digest||''))))return {version,tag:release.tag_name,url:release.html_url,repository,releaseUrl,publishedAt:release.published_at||'',description:String(release.body||'').slice(0,1500),asset,checksum};
 }
 return null;
}
function validUrl(url){
 const parsed=new URL(url);
 if(parsed.protocol!=='https:'||!['api.github.com','release-assets.githubusercontent.com','objects.githubusercontent.com','github.com'].includes(parsed.hostname))throw Error('Unexpected GitHub download host.');
 if(parsed.username||parsed.password)throw Error('Credentials in update URLs are not allowed.');
 return parsed;
}
function getBytes(url,options={}){
 return network.withRetry(()=>getBytesOnce(url,options));
}
function getBytesOnce(url,{maxBytes=MAX_JSON,accept='application/vnd.github+json',redirects=3,token='',probe=false}={}){
 return new Promise((resolve,reject)=>{
  let u;try{u=validUrl(url);}catch(e){reject(e);return;}
  const headers={'User-Agent':'atgv-aiatech-assist-updater','Accept':accept,'X-GitHub-Api-Version':'2022-11-28'};
  // Send existing credentials only to approved GitHub repository release APIs.
  const allowed=[...RELEASE_REPOSITORIES,'aiamalaysia/my-fow-technology-app-techassists-enterprise-skills','aidilazharo/tech-stacks-skills'];
  if(token&&u.hostname==='api.github.com'&&allowed.some(repo=>u.pathname==='/repos/'+repo+'/releases'||u.pathname.startsWith('/repos/'+repo+'/releases/'))||token&&u.hostname==='api.github.com'&&aiaBranches.REPOSITORIES.some(repo=>['/commits/main','/commits/development','/contents/package.json','/contents/VERSION','/contents/catalog.json'].some(s=>u.pathname==='/repos/'+repo+s)))headers.Authorization='Bearer '+token;
  if(probe)headers.Range='bytes=0-3';
  let transport;try{transport=network.optionsFor(u);}catch(error){reject(error);return;}
  const request=https.get(u,{...transport,headers,timeout:15000,rejectUnauthorized:true},response=>{
   const status=response.statusCode||0;
   if([301,302,303,307,308].includes(status)&&response.headers.location){
    response.resume();if(redirects<1){reject(Error('Too many GitHub redirects.'));return;}
    const next=new URL(response.headers.location,u).toString();
    getBytesOnce(next,{maxBytes,accept,redirects:redirects-1,token,probe}).then(resolve,reject);return;
   }
   if(status!==200&&!(probe&&status===206)){response.resume();reject(Error(`GitHub release request returned HTTP ${status}.`));return;}
   if(probe){
    // A real GET (not metadata or HEAD) follows GitHub's asset redirects.
    // Stop after four bytes even if the server ignores Range.
    let prefix=Buffer.alloc(0);
    response.on('error',reject);
    response.on('data',chunk=>{
     prefix=Buffer.concat([prefix,chunk.subarray(0,4-prefix.length)]);
     if(prefix.length===4){resolve(prefix);response.destroy();}
    });
    response.on('end',()=>{if(prefix.length<4)reject(Error('GitHub release asset is empty or truncated.'));});
    return;
   }
   const chunks=[];let length=0;
   response.on('data',chunk=>{length+=chunk.length;if(length>maxBytes){response.destroy(Error('GitHub update download exceeds size limit.'));return;}chunks.push(chunk);});
   response.on('error',reject);response.on('end',()=>resolve(Buffer.concat(chunks)));
  });
  request.on('timeout',()=>request.destroy(Object.assign(Error('GitHub update request timed out.'),{code:'ETIMEDOUT'})));
  request.on('error',reject);
 });
}
async function fetchReleaseList({repositoryUrl=DEFAULT_RELEASE_URL,request=getBytes}={}){
 const repo=parseRepositoryUrl(repositoryUrl);
 // /latest excludes prereleases. Always compare the full releases list, even
 // when a stable release exists, so a newer approved prerelease is not missed.
 let stable=null;
 if(repo.api!==repo.listApi){
  try{
   const bytes=await request(repo.api,{maxBytes:MAX_JSON});
   stable=JSON.parse(bytes.toString('utf8'));
  }catch{/* No latest stable release; verified prereleases may still exist. */}
 }
 try{
  const bytes=await request(repo.listApi,{maxBytes:MAX_JSON});
  const data=JSON.parse(bytes.toString('utf8'));
  if(!Array.isArray(data))throw Error('Invalid GitHub Releases response.');
  return {repo,releases:stable?[...data,stable]:data};
 }catch(error){
  // A failed list request must not hide the independently accessible latest release.
  if(stable&&!stable.draft&&parseVersion(stable.tag_name))return {repo,releases:[stable],warnings:[repo.repository+': full release list unavailable; checked latest release.']};
  throw error;
 }
}
async function latestRelease({version,repositoryUrl=DEFAULT_RELEASE_URL,request=getBytes,includeCurrent=false}={}){
 const {repo,releases}=await fetchReleaseList({repositoryUrl,request});
 const checked=await aiaBranches.inspect(repo.repository,request);
 const release=selectRelease(releases,version,repo.url,{includeCurrent});
 return aiaBranches.annotate({release,latest:release},checked).release;
}
async function latestAcrossRepositories({version,request=getBytes,includeCurrent=true,verifyAccess=false,exactVersion='',excludeRepository='',installedManifest=null}={}){
 const [results,branchCheck]=await Promise.all([Promise.allSettled(RELEASE_REPOSITORIES.map(repository=>fetchReleaseList({repositoryUrl:`https://github.com/${repository}/releases/latest`,request}))),aiaBranches.inspect(REPO,request)]);
 const errors=results.flatMap((result,index)=>result.status==='rejected'?[RELEASE_REPOSITORIES[index]+': '+String(result.reason?.message||result.reason)]:[]);
 if(errors.length===results.length&&!branchCheck.branches.length)throw network.aggregate('extension',results,errors);
 const found=[];
 for(const result of results.filter(x=>x.status==='fulfilled')){
  const {repo,releases,warnings=[]}=result.value;
  errors.push(...warnings);
  for(const row of releases){
   const parsed=parseVersion(row?.tag_name);
   if(!parsed||row.draft||!String(row.html_url||'').startsWith(`https://github.com/${repo.repository}/releases/tag/`))continue;
   found.push({version:parsed.slice(0,3).join('.'),build:parsed[3],tag:row.tag_name,url:row.html_url,repository:repo.repository,publishedAt:row.published_at||'',row,releaseUrl:repo.url});
  }
 }
 found.sort((a,b)=>compareVersion(b.version,a.version)||releaseTime(b.row)-releaseTime(a.row)||b.build-a.build||RELEASE_REPOSITORIES.indexOf(a.repository)-RELEASE_REPOSITORIES.indexOf(b.repository));
 const newest=found[0];
 if(!newest)return aiaBranches.annotate({release:null,latest:null,errors},branchCheck);
 let release=selectRelease([newest.row],version,newest.releaseUrl,{includeCurrent});
 if(verifyAccess){
  release=null;const seen=new Set(),sameVersionBuilds=[];
  for(const candidate of found){
   if(compareVersion(candidate.version,version)<0||(exactVersion&&candidate.version!==exactVersion)||candidate.repository===excludeRepository)continue;
   const key=candidate.repository+'|'+candidate.tag;if(seen.has(key))continue;seen.add(key);
   const next=selectRelease([candidate.row],version,candidate.releaseUrl,{includeCurrent});
   if(!next)continue;
   try{
    await assertReleaseAccessible(next,{request});
    if(installedManifest&&compareVersion(next.version,version)===0){
     const build=await inspectReleaseBuild(next,{request});
     if(build)sameVersionBuilds.push({release:next,build});
     continue;
    }
    release=next;break;
   }catch{errors.push(candidate.repository+': release package or build identity unavailable.');}
  }
  if(!release&&sameVersionBuilds.length){
   // Release metadata can be touched without rebuilding the package. Compare
   // the verified embedded payload SHA and build timestamp across both sources.
   sameVersionBuilds.sort((a,b)=>Date.parse(b.build.builtAt)-Date.parse(a.build.builtAt));
   const selected=sameVersionBuilds.find(x=>buildIdentity.eligibleBuild(installedManifest,x.build))||sameVersionBuilds[0];
   release={...selected.release,buildIdentity:selected.build};
  }
 }
 const matchesLatest=!!release&&release.repository===newest.repository&&release.tag===newest.tag;
 return aiaBranches.annotate({release,latest:{version:newest.version,tag:newest.tag,url:newest.url,repository:newest.repository,publishedAt:newest.publishedAt,installable:matchesLatest,revision:matchesLatest?release.buildIdentity?.revision||'':'',sourceSha:matchesLatest?release.buildIdentity?.sourceSha||'':''},errors:[...new Set(errors)]},branchCheck);
}
function verifyChecksum(checksumBytes,assetBytes,filename){
 const lines=checksumBytes.toString('utf8').split(/\r?\n/);
 const digest=crypto.createHash('sha256').update(assetBytes).digest('hex');
 const matching=lines.find(line=>{
  const parts=/^([a-f0-9]{64})\s+\*?([^\s]+)$/.exec(line.trim());
  return parts&&path.posix.basename(parts[2])===filename&&parts[1]===digest;
 });
 if(!matching)throw Error('VSIX checksum verification failed; the upgrade was not installed.');
 return digest;
}
async function verifiedBytes(release,{request=getBytes,onProgress=async()=>{}}={}){
 if(!release)throw Error('Verified release required.');
 const filename=`atgv-aiatech-assist-${release.version}.vsix`;
 const repo=parseRepositoryUrl(release.releaseUrl||DEFAULT_RELEASE_URL);
 if(release.repository&&release.repository!==repo.repository)throw Error('Release repository does not match its source.');
 const digest=String(release.asset?.digest||'');
 const checksumValid=validAsset(release.checksum,'vsix.sha256',repo.repository);
 if(!validAsset(release.asset,filename,repo.repository)||(!checksumValid&&!/^sha256:[a-f0-9]{64}$/.test(digest)))throw Error('Release assets are not trusted GitHub API assets.');
 await onProgress('downloading');
 const [vsix,checksum]=await Promise.all([
  request(release.asset.url,{maxBytes:MAX_ASSET,accept:'application/octet-stream'}),
  checksumValid?request(release.checksum.url,{maxBytes:10000,accept:'application/octet-stream'}):Promise.resolve(null)
 ]);
 if(vsix.length!==release.asset.size)throw Error('Downloaded VSIX size does not match the release metadata.');
 await onProgress('verifying');
 if(checksum)verifyChecksum(checksum,vsix,filename);
 if(digest&&digest!=='sha256:'+crypto.createHash('sha256').update(vsix).digest('hex'))throw Error('VSIX GitHub asset digest verification failed; the upgrade was not installed.');
 return vsix;
}
// Only cached after a full checksum-verified download. GitHub digest changes
// on replaced assets; absent digest means reverify, never trust a reused tag.
const inspectedBuilds=new Map();
async function inspectReleaseBuild(release,{request=getBytes}={}){
 const digest=String(release.asset?.digest||'');
 const key=release.repository+'|'+release.version+'|'+release.asset?.url+'|'+digest;
 const cacheable=/^sha256:[a-f0-9]{64}$/.test(digest);
 if(cacheable&&inspectedBuilds.has(key))return inspectedBuilds.get(key);
 const bytes=await verifiedBytes(release,{request});
 const build=buildIdentity.identity(buildIdentity.readManifest(bytes),release.version);
 if(cacheable){if(inspectedBuilds.size>=8)inspectedBuilds.delete(inspectedBuilds.keys().next().value);inspectedBuilds.set(key,build);}
 return build;
}
async function downloadVerified(release,{directory,request=getBytes,onProgress=async()=>{}}={}){
 if(!directory)throw Error('Verified release and local staging directory required.');
 const vsix=await verifiedBytes(release,{request,onProgress});
 let identity=null;
 try{identity=buildIdentity.identity(buildIdentity.readManifest(vsix),release.version);}catch{/* Legacy numeric-only packages keep their canonical filename. */}
 const revision=identity?.revision;
 const filename=`atgv-aiatech-assist-${release.version}${typeof revision==='string'&&/^[A-Z]{1,12}$/.test(revision)?'.'+revision:''}.vsix`;
 await onProgress('staging');
 await fs.mkdir(directory,{recursive:true});
 const target=path.join(directory,filename);
 await fs.writeFile(target+'.part',vsix,{mode:0o600});await fs.rename(target+'.part',target);
 return target;
}
// A release listing is not proof that the actual binary or checksum is accessible.
async function assertReleaseAccessible(release,{request=getBytes}={}){
 const asset=release?.asset||release?.archive;
 const filename=asset?.name;
 const repository=release?.repository;
 const library=!!release?.archive;
 const expected=library?'tech-stacks-skills-'+release?.version+'-source.zip':'atgv-aiatech-assist-'+release?.version+'.vsix';
 const checksumName=library?'library-source.sha256':'vsix.sha256';
 const allowed=library?['aiamalaysia/my-fow-technology-app-techassists-enterprise-skills','aidilazharo/tech-stacks-skills']:RELEASE_REPOSITORIES;
 const trusted=(a,name)=>!!a&&validAsset(a,name,repository)&&/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/releases\/assets\/\d+$/.test(a.url);
 if(!allowed.includes(repository)||filename!==expected||!trusted(asset,expected))throw Error('Release package is not verified.');
 const checksum=trusted(release.checksum,checksumName)?release.checksum:null;
 if(!checksum&&!(/^sha256:[a-f0-9]{64}$/.test(String(asset.digest||''))&&(!library||/-local\.[a-f0-9]{7,40}$/.test(release.tag))))throw Error('Release checksum is not verified.');
 const [prefix,proof]=await Promise.all([
  request(asset.url,{accept:'application/octet-stream',maxBytes:4,probe:true}),
  checksum?request(checksum.url,{accept:'application/octet-stream',maxBytes:10000}):Promise.resolve(null)
 ]);
 if(prefix.length<4||prefix[0]!==0x50||prefix[1]!==0x4b||prefix[2]!==3||prefix[3]!==4)throw Error('GitHub did not return a ZIP package.');
 if(proof&&!proof.toString('utf8').split(/\r?\n/).some(line=>{
  const match=/^([a-f0-9]{64})\s+\*?([^\s]+)$/.exec(line.trim());
  return match&&path.posix.basename(match[2])===expected&&(!asset.digest||asset.digest==='sha256:'+match[1]);
 }))throw Error('Release checksum file is invalid.');
 return true;
}
function authorizedRequest(token,request=getBytes){return async(url,options={})=>{
 try{return await request(url,{...options,token});}
 catch(error){
  const u=new URL(url);
  const publicRelease=u.hostname==='api.github.com'&&['aidilazharo/aiatech-assist','aidilazharo/tech-stacks-skills'].some(repo=>u.pathname==='/repos/'+repo+'/releases'||u.pathname.startsWith('/repos/'+repo+'/releases/'));
  if(!token||!publicRelease||!require('./library-source-fallback').accessFailure(error)||/rate.limit|retry.after|too many requests/i.test(String(error?.message||error)))throw error;
  return request(url,{...options,token:''});
 }
};}
module.exports={inspectReleaseBuild,assertReleaseAccessible,authorizedRequest,REPO,RELEASE_REPOSITORIES,API,DEFAULT_RELEASE_URL,PINNED_RELEASE_URL,parseRepositoryUrl,releaseUrlForRepository,parseVersion,compareVersion,selectRelease,verifyChecksum,latestRelease,latestAcrossRepositories,downloadVerified,getBytes};
