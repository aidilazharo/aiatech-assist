'use strict';
// One cumulative integration branch per active Jira project. Source branches
// are Jira-keyed and isolated; never reset, force-push or merge to production.
const fs=require('node:fs/promises'),path=require('node:path');
const {runGit}=require('./developer-br-pipeline');
const handoff=require('./git-handoff-coordinator');
const api=require('./repo-sync-github-api');
const SHA=/^[a-f0-9]{40}$/;
function releaseRef(projectKey){
 const key=String(projectKey||'').toLowerCase();
 if(!/^[a-z][a-z0-9_]{0,29}$/.test(key))throw Error('Valid Jira project key required for release integration.');
 return 'release/'+key+'-integration';
}
function taskRef(key){return handoff.featureRef(key);}
function identity(owner,name){if(!/^[A-Za-z0-9-]+$/.test(owner||'')||!/^[A-Za-z0-9_.-]+$/.test(name||''))throw Error('Configure the GitHub repository.');return {owner,repo:name,name:owner+'/'+name};}
function createService({owner,name,projectKey,token,request=api.githubRequest,git=runGit,driver=require('./developer-git'),guard=()=>true}){
 const repo=identity(owner,name),base=releaseRef(projectKey);
 const call=async(method,suffix,payload)=>{if(!guard())throw Error('Project changed; Git integration stopped.');return request(repo,token,method,suffix,payload);};
 const ok=(result,status,message)=>{if(result?.status!==status)throw Error(message+' (HTTP '+String(result?.status||0)+').');return result.body;};
 const checkRepo=async(root,write=false)=>{
  const local=await driver.repository(root);
  if(!driver.matchesGithubRepo(local.remote,owner,name))throw Error('Git origin does not match the configured project repository.');
  const remote=ok(await call('GET',''),200,'GitHub repository lookup');
  if(String(remote.full_name||'').toLowerCase()!==repo.name.toLowerCase()||remote.permissions?.pull!==true||write&&(remote.permissions?.push!==true||remote.archived||remote.disabled))throw Error('Verified project GitHub access is required.');
  return remote;
 };
 const branchSha=async(branch)=>{
  const result=await call('GET','/git/ref/heads/'+branch.split('/').map(encodeURIComponent).join('/'));
  if(result.status===404)return '';
  const value=ok(result,200,'GitHub branch lookup');
  if(value.ref!=='refs/heads/'+branch||value.object?.type!=='commit'||!SHA.test(value.object.sha||''))throw Error('GitHub branch identity could not be verified.');
  return value.object.sha;
 };
 const ancestor=async(root,a,b)=>{if(!SHA.test(a||'')||!SHA.test(b||''))throw Error('Invalid Git revision.');return git(root,'merge-base','--is-ancestor',a,b).then(()=>true,()=>false);};
 const fetchBranch=async(root,branch,expected)=>{
  if(!SHA.test(expected||''))throw Error('Remote branch commit is missing.');
  const ref='refs/remotes/origin/'+branch;
  await git(root,'fetch','--no-tags','origin','refs/heads/'+branch+':'+ref);
  if(await git(root,'rev-parse',ref)!==expected||await branchSha(branch)!==expected)throw Error('Remote branch advanced during fetch; retry without overwriting local work.');
  return expected;
 };
 const createRef=async(branch,sha)=>{
  if(!SHA.test(sha||''))throw Error('Invalid branch baseline.');
  const result=await call('POST','/git/refs',{ref:'refs/heads/'+branch,sha});
  if(result.status!==201&&result.status!==422)throw Error('GitHub branch creation failed (HTTP '+result.status+').');
  const observed=await branchSha(branch);
  if(observed!==sha)throw Error('Branch already exists at a different revision; refresh and review.');
  return observed;
 };
 async function readRelease(root,{approvedStackSha,required=false}={}){
  await checkRepo(root);
  const sha=await branchSha(base);
  if(!sha){if(required)throw Error('The cumulative release branch has not been initialized.');return null;}
  await fetchBranch(root,base,sha);
  if(approvedStackSha&&!await ancestor(root,approvedStackSha,sha))throw Error('Release does not contain the approved stack. Review the architecture handoff.');
  return {branch:base,sha};
 }
 async function ensureRelease(root,approvedStackSha){
  const remote=await checkRepo(root,true);
  if(!SHA.test(approvedStackSha||''))throw Error('An approved stack SHA is required.');
  const current=await readRelease(root,{approvedStackSha});
  if(current)return current;
  let sha=approvedStackSha;
  const defaultBranch=String(remote.default_branch||'');
  if(!/^[A-Za-z0-9][A-Za-z0-9/_-]{0,110}$/.test(defaultBranch)||defaultBranch.includes('..'))throw Error('Invalid default branch.');
  const defaultSha=await branchSha(defaultBranch);
  if(defaultSha){
   await fetchBranch(root,defaultBranch,defaultSha);
   if(await ancestor(root,approvedStackSha,defaultSha))sha=defaultSha;
  }
  await createRef(base,sha);
  return readRelease(root,{approvedStackSha,required:true});
 }
 async function prepareTask(root,key,approvedStackSha){
  const release=await ensureRelease(root,approvedStackSha),branch=taskRef(key);
  let sha=await branchSha(branch);
  if(!sha)sha=await createRef(branch,release.sha);
  await fetchBranch(root,branch,sha);
  const location=handoff.worktreePath(root,key),stat=await fs.lstat(location).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  const localRef='refs/heads/'+branch;
  if(stat){
   if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Task worktree path is unsafe.');
   const local=await driver.repository(location);
   if(local.branch!==branch||!local.clean||!driver.matchesGithubRepo(local.remote,owner,name)||await git(location,'rev-parse','--path-format=absolute','--git-common-dir')!==await git(root,'rev-parse','--path-format=absolute','--git-common-dir'))throw Error('Existing task worktree contains changes or belongs to another repository. Review it before resuming.');
   if(!await ancestor(root,local.sha,sha))throw Error('Unpublished or divergent local task commits are preserved. Review and push them before resuming.');
   await git(location,'merge','--ff-only',sha);
  }else{
   if(await git(root,'show-ref','--verify',localRef).then(()=>true,()=>false))throw Error('Task branch is already checked out or exists locally; review before resuming.');
   await fs.mkdir(path.dirname(location),{recursive:true,mode:0o700});
   await git(root,'worktree','add','-b',branch,location,sha);
  }
  if(!await ancestor(root,release.sha,sha)){
   if(!await ancestor(root,sha,release.sha))throw Error('Task and release have diverged. Resolve and test the integration in the task branch; no changes were overwritten.');
   await git(location,'merge','--ff-only',release.sha);
   // Safe fast-forward only. No force or overwrite of parallel contributions.
   if(await branchSha(branch)!==sha)throw Error('Remote task branch advanced; refresh and review.');
   ok(await call('PATCH','/git/refs/heads/'+branch.split('/').map(encodeURIComponent).join('/'),{sha:release.sha,force:false}),200,'Fast-forward task branch');
   sha=release.sha;
  }
  if(await branchSha(branch)!==sha||await git(location,'rev-parse','HEAD')!==sha||await branchSha(base)!==release.sha)throw Error('Remote work advanced during preparation; refresh the task.');
  return {root:location,branch,base,baseSha:release.sha,head:sha,action:'cumulative-task'};
 }
 async function findPr(branch,head,target=base){
  const result=ok(await call('GET','/pulls?state=all&head='+encodeURIComponent(owner+':'+branch)+'&base='+encodeURIComponent(target)+'&per_page=100'),200,'Pull request lookup');
  if(!Array.isArray(result)||result.length>=100)throw Error('Task PR history needs reconciliation.');
  const matching=result.filter(p=>p.head?.ref===branch&&p.base?.ref===target&&String(p.head?.repo?.full_name||'').toLowerCase()===repo.name.toLowerCase()&&String(p.base?.repo?.full_name||'').toLowerCase()===repo.name.toLowerCase());
  const candidates=matching.filter(p=>p.head?.sha===head&&(p.state==='open'||p.merged_at));
  if(candidates.length>1)throw Error('Multiple matching task PRs; review manually.');
  if(!candidates.length&&matching.some(p=>p.state==='open'))throw Error('An open task PR points at another commit. Refresh GitHub.');
  return candidates[0]||null;
 }
 async function openPr(root,key,head){
  await checkRepo(root,true);
  const branch=taskRef(key),release=await readRelease(root,{required:true});
  const prior=await findPr(branch,head);
  if(prior)return prior;
  if(await branchSha(branch)!==head)throw Error('Push the exact task commit before creating its PR.');
  await fetchBranch(root,branch,head);
  if(!await ancestor(root,release.sha,head)||release.sha===head)throw Error('Task must include the latest release and contain a new contribution.');
  const response=await call('POST','/pulls',{head:branch,base,title:key+': integrate task',body:'ATGV Jira task '+key+'. Review this contribution, the current release baseline and validation evidence.',maintainer_can_modify:false});
  if(response.status===422){const existing=await findPr(branch,head);if(existing)return existing;}
  const pr=ok(response,201,'Create task pull request');
  if(pr.head?.sha!==head||pr.base?.ref!==base)throw Error('Created PR revision changed; review before proceeding.');
  return pr;
 }
 async function mergeReviewed(root,key,head,{create=false}={}){
  await checkRepo(root,true);
  const branch=taskRef(key),release=await readRelease(root,{required:true});
  const candidate=create?await openPr(root,key,head):await findPr(branch,head);
  if(!candidate)throw Error('Create the task pull request into '+base+' first.');
  if(!Number.isSafeInteger(candidate.number)||candidate.number<1)throw Error('Invalid task PR number.');
  const pr=ok(await call('GET','/pulls/'+candidate.number),200,'Read task PR');
  if(pr.head?.sha!==head||pr.head?.ref!==branch||pr.base?.ref!==base||String(pr.head?.repo?.full_name||'').toLowerCase()!==repo.name.toLowerCase()||String(pr.base?.repo?.full_name||'').toLowerCase()!==repo.name.toLowerCase())throw Error('Task pull request identity changed.');
  if(pr.merged===true){
   if(!await ancestor(root,head,release.sha))throw Error('Merged task commit is not an ancestor of the current release. Review the merge method and history.');
   return {merged:true,branch,base,head,releaseSha:release.sha,pr:pr.html_url};
  }
  if(pr.state!=='open'||pr.draft||pr.mergeable!==true||pr.mergeable_state!=='clean')return {merged:false,branch,base,head,pr:pr.html_url,reason:'GitHub review/checks or mergeability pending.'};
  if(await branchSha(branch)!==head||!await ancestor(root,release.sha,head)||pr.base?.sha!==release.sha)return {merged:false,branch,base,head,pr:pr.html_url,reason:'Release advanced; integrate its latest changes in the task branch and revalidate.'};
  const reviews=ok(await call('GET','/pulls/'+pr.number+'/reviews?per_page=100'),200,'Read task reviews');
  if(!Array.isArray(reviews)||reviews.length>=100)throw Error('Review history requires manual reconciliation.');
  const latest=new Map();
  for(const item of reviews)if(item.user?.id&&['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(item.state))latest.set(String(item.user.id),item);
  const review=[...latest.values()].filter(x=>String(x.user.id)!==String(pr.user?.id));
  if(!review.some(x=>x.state==='APPROVED'&&x.commit_id===head)||review.some(x=>x.state==='CHANGES_REQUESTED'))return {merged:false,branch,base,head,pr:pr.html_url,reason:'Independent approval of the exact task commit is required.'};
  const checks=ok(await call('GET','/commits/'+head+'/check-runs?per_page=100'),200,'Read task checks');
  const status=ok(await call('GET','/commits/'+head+'/status?per_page=100'),200,'Read task status');
  if(!Array.isArray(checks.check_runs)||checks.total_count>checks.check_runs.length||checks.check_runs.some(c=>c.status!=='completed'||!['success','neutral','skipped'].includes(c.conclusion))||status.total_count>0&&status.state!=='success')return {merged:false,branch,base,head,pr:pr.html_url,reason:'Commit checks are pending or failed.'};
  if(await branchSha(base)!==release.sha||await branchSha(branch)!==head)throw Error('Remote branches advanced; review again.');
  const merged=ok(await call('PUT','/pulls/'+pr.number+'/merge',{sha:head,merge_method:'merge'}),200,'Merge reviewed task');
  if(merged.merged!==true||!SHA.test(merged.sha||''))throw Error('GitHub did not confirm the task merge.');
  const after=await readRelease(root,{required:true});
  if(!await ancestor(root,head,after.sha)||!await ancestor(root,release.sha,after.sha))throw Error('Merged task could not be verified on the cumulative release; reconcile before completing Jira.');
  return {merged:true,branch,base,head,releaseSha:after.sha,pr:pr.html_url};
 }
 async function verifyIntegrated(root,key,{required=false}={}){
  const release=await readRelease(root,{required}),branch=taskRef(key);
  if(!release)return null;
  let sha=await branchSha(branch),pr;
  if(sha){await fetchBranch(root,branch,sha);pr=await findPr(branch,sha);}
  else{
   // A deleted merged feature branch is not missing delivery evidence. Verify
   // the exact merged PR and its head ancestry from the release itself.
   const rows=ok(await call('GET','/pulls?state=closed&head='+encodeURIComponent(owner+':'+branch)+'&base='+encodeURIComponent(base)+'&per_page=100'),200,'Read merged task history');
   if(!Array.isArray(rows)||rows.length>=100)throw Error('Task PR history needs reconciliation.');
   const merged=rows.filter(p=>p.merged_at&&p.head?.ref===branch&&p.base?.ref===base&&String(p.head?.repo?.full_name||'').toLowerCase()===repo.name.toLowerCase()&&String(p.base?.repo?.full_name||'').toLowerCase()===repo.name.toLowerCase()&&SHA.test(p.head?.sha||''));
   if(merged.length>1)throw Error('Multiple merged task revisions; reconcile the exact delivery before completion.');
   if(!merged.length){if(required)throw Error('No published contribution for '+key+'; integrate its task branch first.');return null;}
   pr=merged[0];sha=pr.head.sha;
  }
  if(!pr?.merged_at||!Number.isSafeInteger(pr.number)||pr.number<1)throw Error('Task '+key+' is not merged into '+base+'. Review and integrate the task PR before completion.');
  const verified=ok(await call('GET','/pulls/'+pr.number),200,'Verify merged task PR');
  if(verified.merged!==true||verified.head?.sha!==sha||verified.head?.ref!==branch||verified.base?.ref!==base||String(verified.head?.repo?.full_name||'').toLowerCase()!==repo.name.toLowerCase()||String(verified.base?.repo?.full_name||'').toLowerCase()!==repo.name.toLowerCase()||!await ancestor(root,sha,release.sha))throw Error('Merged task evidence does not match current integration; reconcile before completion.');
  return {branch,base,head:sha,releaseSha:release.sha,pr:verified.html_url};
 }
 // Promotion is a reviewed GitHub PR, never a direct main push.
 async function production(root,expectedSha,{merge=false,validate}={}){
  if(!SHA.test(expectedSha||'')||typeof validate!=='function')throw Error('Exact release SHA and live production readiness validation are required.');
  await checkRepo(root,true);
  const target='main',release=await readRelease(root,{required:true}),mainSha=await branchSha(target);
  if(release.sha!==expectedSha||!mainSha)throw Error('Release or main changed; refresh production readiness.');
  await fetchBranch(root,target,mainSha);
  const prior=await findPr(base,expectedSha,target);
  const identity=p=>p?.head?.sha===expectedSha&&p.head?.ref===base&&p.base?.ref===target&&String(p.head?.repo?.full_name||'').toLowerCase()===repo.name.toLowerCase()&&String(p.base?.repo?.full_name||'').toLowerCase()===repo.name.toLowerCase();
  if(prior?.merged_at){
   const p=ok(await call('GET','/pulls/'+prior.number),200,'Read merged production PR');
   if(!identity(p)||p.merged!==true||!await ancestor(root,expectedSha,mainSha))throw Error('Existing production merge needs reconciliation.');
   return {merged:true,sha:expectedSha,mainSha,pr:p.html_url};
  }
  if(mainSha===expectedSha||!await ancestor(root,mainSha,expectedSha))throw Error('Integration must contain the current main and new contributions; reconcile before production.');
  const assertBaseline=async()=>{if(await branchSha(base)!==expectedSha||await branchSha(target)!==mainSha)throw Error('Release or main advanced; revalidate and review again.');};
  await validate(release);await assertBaseline();
  let candidate=prior;
  if(!candidate){
   if(merge)throw Error('Create and review the production pull request first.');
   const result=await call('POST','/pulls',{head:base,base:target,title:'ATGV: promote verified integrated release',body:'ATGV production candidate '+expectedSha+'. Jira readiness and SHA-bound QA/UAT sign-offs were verified before opening this PR. Review the complete integrated release and required checks.',maintainer_can_modify:false});
   if(result.status===422)candidate=await findPr(base,expectedSha,target);
   else candidate=ok(result,201,'Create production pull request');
  }
  if(!identity(candidate)||!Number.isSafeInteger(candidate.number)||candidate.number<1)throw Error('Production PR identity changed.');
  if(!merge)return {merged:false,sha:expectedSha,pr:candidate.html_url,reason:'Independent production review and checks required.'};
  const pr=ok(await call('GET','/pulls/'+candidate.number),200,'Read production pull request');
  if(!identity(pr)||pr.base?.sha!==mainSha||pr.state!=='open'||pr.draft||pr.mergeable!==true||pr.mergeable_state!=='clean')throw Error('Production PR is not clean and ready at the reviewed baseline.');
  const protection=ok(await call('GET','/branches/main'),200,'Verify main protection');
  if(protection.protected!==true||protection.commit?.sha!==mainSha)throw Error('Protected main at the reviewed baseline is required for production promotion.');
  const reviews=ok(await call('GET','/pulls/'+pr.number+'/reviews?per_page=100'),200,'Read production approvals');
  if(!Array.isArray(reviews)||reviews.length>=100)throw Error('Production review history needs reconciliation.');
  const latest=new Map();
  for(const item of reviews)if(item.user?.id&&['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(item.state))latest.set(String(item.user.id),item);
  const independent=[...latest.values()].filter(x=>String(x.user.id)!==String(pr.user?.id));
  if(!independent.some(x=>x.state==='APPROVED'&&x.commit_id===expectedSha)||independent.some(x=>x.state==='CHANGES_REQUESTED'))throw Error('Independent approval of the exact production commit is required.');
  const checks=ok(await call('GET','/commits/'+expectedSha+'/check-runs?per_page=100'),200,'Read production checks');
  const status=ok(await call('GET','/commits/'+expectedSha+'/status?per_page=100'),200,'Read production status');
  if(!Array.isArray(checks.check_runs)||checks.total_count>checks.check_runs.length||checks.check_runs.some(c=>c.status!=='completed'||!['success','neutral','skipped'].includes(c.conclusion))||status.total_count>0&&status.state!=='success'||!checks.check_runs.some(c=>c.conclusion==='success')&&!(status.total_count>0&&status.state==='success'))throw Error('Successful production checks on the exact release SHA are required.');
  await validate(release);await assertBaseline();
  const merged=ok(await call('PUT','/pulls/'+pr.number+'/merge',{sha:expectedSha,merge_method:'merge'}),200,'Merge reviewed production release');
  if(merged.merged!==true||!SHA.test(merged.sha||''))throw Error('GitHub did not confirm the production merge.');
  const after=await branchSha(target);await fetchBranch(root,target,after);
  if(!await ancestor(root,expectedSha,after)||!await ancestor(root,mainSha,after)||!await ancestor(root,merged.sha,after))throw Error('Production merge could not be verified. Reconcile GitHub before deployment.');
  return {merged:true,sha:expectedSha,mainSha:after,pr:pr.html_url};
 }
 // A merged PR alone is not deployment. Require the actual production
 // environment to report success on the exact merge commit.
 async function verifyProductionDeployment(root){
  await checkRepo(root);const release=await readRelease(root,{required:true}),main=await branchSha('main');
  if(!main)throw Error('Production main is unavailable.');
  await fetchBranch(root,'main',main);
  const candidate=await findPr(base,release.sha,'main');
  if(!candidate?.merged_at)throw Error('The current integrated release has not been promoted through a production PR.');
  const pr=ok(await call('GET','/pulls/'+candidate.number),200,'Verify production PR');
  const commit=pr.merge_commit_sha;
  if(pr.merged!==true||pr.head?.sha!==release.sha||pr.head?.ref!==base||pr.base?.ref!=='main'||String(pr.head?.repo?.full_name||'').toLowerCase()!==repo.name.toLowerCase()||String(pr.base?.repo?.full_name||'').toLowerCase()!==repo.name.toLowerCase()||!SHA.test(commit||'')||!await ancestor(root,commit,main)||!await ancestor(root,release.sha,commit))throw Error('Production merge evidence does not match current release.');
  const deployments=ok(await call('GET','/deployments?sha='+commit+'&environment=production&per_page=100'),200,'Read production deployment');
  if(!Array.isArray(deployments)||deployments.length>=100)throw Error('Production deployment inventory needs reconciliation.');
  const candidates=deployments.filter(d=>d.sha===commit&&d.environment==='production'&&Number.isSafeInteger(d.id)&&d.id>0).sort((a,b)=>b.id-a.id);
  if(!candidates.length)throw Error('No production deployment exists for the verified merge commit. Deploy using the approved environment.');
  const deployment=candidates[0],statuses=ok(await call('GET','/deployments/'+deployment.id+'/statuses?per_page=100'),200,'Read deployment status');
  if(!Array.isArray(statuses)||!statuses.length||statuses[0].state!=='success'||statuses[0].environment&&statuses[0].environment!=='production')throw Error('The latest exact-commit production deployment has not succeeded.');
  if(await branchSha(base)!==release.sha)throw Error('Integrated release advanced while checking deployment.');
  return {releaseSha:release.sha,commit,deploymentId:deployment.id,verified:true};
 }
 return {base,readRelease,ensureRelease,prepareTask,openPr,mergeReviewed,verifyIntegrated,production,verifyProductionDeployment};
}
module.exports={releaseRef,taskRef,createService};
