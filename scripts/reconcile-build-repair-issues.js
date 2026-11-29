'use strict';
// Only close owner-created ATGV fallback issues after their exact tracked
// tests pass on the current main commit. Issue bodies are data, never commands.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync,execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const {summary}=require('./run-test-groups');
const repo=process.env.GITHUB_REPOSITORY||'';
const sha=process.env.GITHUB_SHA||'';
const digest=i=>crypto.createHash('sha256').update(JSON.stringify([i.title,i.body,i.updated_at,i.user?.login])).digest('hex');
function parseIssue(issue,repository){
 if(issue.state!=='open'||issue.pull_request||String(issue.user?.login).toLowerCase()!==repository.split('/')[0].toLowerCase()||!Number.isSafeInteger(issue.number)||issue.number<1)return null;
 const fingerprint=/^ATGV build repair fallback \[([a-f0-9]{16})\]$/.exec(issue.title||'')?.[1];
 const body=String(issue.body||'').replace(/\r\n/g,'\n');
 if(!fingerprint||!body.startsWith('Automated fallback request.'))return null;
 const field=name=>{const matches=body.split('\n').filter(x=>x.startsWith(name+': '));return matches.length===1?matches[0].slice(name.length+2):'';};
 if(field('Repository')!==repository||field('Fingerprint')!==fingerprint||!['NO_FIX_GENERATED','REPAIR_REJECTED'].includes(field('Status')))return null;
 const source=field('Source'),files=[...new Set(field('Tracked test paths').split(',').map(x=>x.trim()))];
 if(!/^[a-f0-9]{40}$/.test(source)||!files.length||files.length>30||files.some(x=>!/^test\/[A-Za-z0-9][A-Za-z0-9_.-]*\.test\.js$/.test(x)))return null;
 return {number:issue.number,source,files,digest:digest(issue)};
}
function gh(args){return JSON.parse(execFileSync('gh',['api',...args],{cwd:root,encoding:'utf8',maxBuffer:20*1024*1024}));}
function git(args){return execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();}
function ancestor(source){try{git(['merge-base','--is-ancestor',source,sha]);return true;}catch{return false;}}
function tracked(file){
 try{return fs.lstatSync(path.join(root,file)).isFile()&&git(['ls-files','--error-unmatch','--',file])===file;}catch{return false;}
}
function validEnvironment(){
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)||!/^[a-f0-9]{40}$/.test(sha)||process.env.GITHUB_REF!=='refs/heads/main')throw Error('Expected a trusted main workflow.');
}
function collect(){
 const pages=gh(['--paginate','--slurp','repos/'+repo+'/issues?state=open&per_page=100']);
 return pages.flat().map(i=>parseIssue(i,repo)).filter(Boolean).filter(i=>ancestor(i.source)&&i.files.every(tracked));
}
function run(file){
 const env={...process.env};delete env.GH_TOKEN;delete env.GITHUB_TOKEN;
 const result=spawnSync(process.execPath,['--require','./test/local-network-only.js','--test','--test-reporter=tap',file],{cwd:root,env,encoding:'utf8',maxBuffer:32*1024*1024,timeout:20*60*1000});
 const stats=summary(result.stdout||'');
 const ok=result.status===0&&!result.error&&!result.signal&&stats.tests>0&&stats.pass===stats.tests&&stats.fail===0&&stats.cancelled===0&&stats.skipped===0&&stats.todo===0;
 console.log(file+': '+(ok?'PASS':'NOT VERIFIED')+' ('+JSON.stringify(stats)+')');
 return ok;
}
function verify(issues){
 if(git(['rev-parse','HEAD'])!==sha)throw Error('Unexpected checkout SHA.');
 const results=new Map(),eligible=[];
 for(const issue of issues){
  if(!ancestor(issue.source)||!issue.files.every(tracked))continue;
  for(const file of issue.files)if(!results.has(file))results.set(file,run(file));
  if(issue.files.every(file=>results.get(file)))eligible.push({number:issue.number,digest:issue.digest});
 }
 if(git(['rev-parse','HEAD'])!==sha)throw Error('Checkout changed during tests.');
 return eligible;
}
function close(evidence){
 if(gh(['repos/'+repo+'/git/ref/heads/main']).object?.sha!==sha){console.log('main advanced; retain issues until next verification.');return;}
 for(const item of evidence){
  if(!Number.isSafeInteger(item.number)||item.number<1||!/^[a-f0-9]{64}$/.test(item.digest))continue;
  const endpoint='repos/'+repo+'/issues/'+item.number;
  const latest=gh([endpoint]),parsed=parseIssue(latest,repo);
  if(!parsed||parsed.digest!==item.digest)continue;
  if(gh(['repos/'+repo+'/git/ref/heads/main']).object?.sha!==sha){console.log('main advanced; stop closing.');return;}
  const updated=gh(['--method','PATCH',endpoint,'-f','state=closed','-f','state_reason=completed']);
  if(updated.state!=='closed')throw Error('GitHub did not close issue '+item.number);
  const link='https://github.com/'+repo+'/actions/runs/'+process.env.GITHUB_RUN_ID;
  gh(['--method','POST',endpoint+'/comments','-f','body=Completed: all tracked regression test files passed without skips or failures on main commit '+sha+'. Verification: '+link+'. This confirms the reported test failure no longer reproduces; it is not a full release certification.']);
  console.log('Closed #'+item.number+' as completed.');
 }
}
if(require.main===module){
 validEnvironment();
 const mode=process.argv[2],file=process.argv[3];
 if(mode==='collect')fs.writeFileSync(file,JSON.stringify(collect()));
 else if(mode==='verify'){
  const eligible=verify(JSON.parse(fs.readFileSync(file,'utf8')));
  fs.appendFileSync(process.env.GITHUB_OUTPUT,'evidence='+JSON.stringify(eligible)+'\n');
 }else if(mode==='close')close(JSON.parse(process.env.ATGV_REPAIR_EVIDENCE||'[]'));
 else throw Error('Expected collect, verify or close.');
}
module.exports={parseIssue};
