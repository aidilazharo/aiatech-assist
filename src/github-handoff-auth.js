'use strict';
// Process-only GitHub authentication. Never place a PAT in a URL, command
// argument, Git config file, log or credential helper. No shell is involved.
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const {gitFailure}=require('./github-credential-validator');
function identity(owner,name){
 if(!/^[A-Za-z0-9-]{1,39}$/.test(String(owner||''))||!/^[-.A-Za-z0-9_]{1,100}$/.test(String(name||''))||['.','..'].includes(name))
  throw Error('Configure the project GitHub repository before publishing its handoff.');
 return 'https://github.com/'+owner+'/'+name+'.git';
}
function authEnvironment(url,token,parent=process.env){
 if(typeof token!=='string'||!token.trim()||/[\x00-\x20\x7f]/.test(token))throw Error('Connect a valid GitHub account or PAT in ATGV Settings before publishing the approved stack.');
 if(!/^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[-.A-Za-z0-9_]{1,104}\.git$/.test(url))throw Error('GitHub handoff authentication requires the configured GitHub Cloud repository.');
 const env={...parent,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'};
 // Do not inherit tracing, command-line config or interactive askpass.
 for(const key of Object.keys(env))if(/^GIT_TRACE|^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$|^GIT_CURL_VERBOSE$|^GIT_ASKPASS$|^SSH_ASKPASS$|^GCM_TRACE/i.test(key))delete env[key];
 const entries=[
  ['credential.helper',''],
  ['http.followRedirects','false'],
  ['http.'+url+'.followRedirects','false'],
  ['http.'+url+'.extraHeader',''],
  ['http.'+url+'.extraHeader','Authorization: Basic '+Buffer.from('x-access-token:'+token,'utf8').toString('base64')]
 ];
 env.GIT_CONFIG_COUNT=String(entries.length);
 entries.forEach(([key,value],i)=>{env['GIT_CONFIG_KEY_'+i]=key;env['GIT_CONFIG_VALUE_'+i]=value;});
 return env;
}
async function remote(root,{owner,name,token},{execute=exec}={}){
 const url=identity(owner,name);
 const env=authEnvironment(url,token);
 const local=async(...args)=>{
  try{return String((await execute('git',args,{cwd:root,timeout:60000,maxBuffer:4*1024*1024,windowsHide:true,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'}})).stdout||'').trim();}
  catch{throw Error('Unable to verify configured GitHub repository origin. Check project repository settings.');}
 };
 const matches=require('./developer-git').matchesGithubRepo;
 // get-url expands insteadOf and pushInsteadOf. Reject multiple or mismatched
 // origins before any authenticated network request. Use explicit HTTPS even
 // if the verified local origin uses SSH, without modifying origin.
 const [read,write,expanded]=await Promise.all([local('remote','get-url','--all','origin'),local('remote','get-url','--push','--all','origin'),local('ls-remote','--get-url',url)]);
 if(![read,write].every(v=>!v.includes('\n')&&matches(v,owner,name))||expanded!==url)
  throw Error('GitHub fetch or push origin differs from the configured project repository. No credentials sent.');
 async function run(operation,args){
  try{return String((await execute('git',args,{cwd:root,timeout:90000,maxBuffer:4*1024*1024,windowsHide:true,env})).stdout||'').trim();}
  catch(error){throw Error('GitHub handoff '+operation+' failed. '+gitFailure(error)+' Review ATGV Settings → GitHub; no approval was recorded for an unverified push.');}
 }
 function ref(branch){
  if(!/^tech-stack\/[a-z][a-z0-9-]{0,48}-v[0-9]{1,4}(?:-[a-f0-9]{12})?$/.test(branch))throw Error('Invalid approved stack handoff branch.');
  return 'refs/heads/'+branch;
 }
 return {
  async sha(branch){const expected=ref(branch),out=await run('verification',['ls-remote','--heads',url,expected]);const rows=out.split('\n').filter(Boolean).map(line=>line.split(/\s+/));return rows.length===1&&rows[0][1]===expected&&/^[a-f0-9]{40}$/.test(rows[0][0])?rows[0][0]:'';},
  async publish(branch,sha){if(!/^[a-f0-9]{40}$/.test(sha))throw Error('Invalid approved Git SHA.');return run('publication',['push','--force-with-lease='+ref(branch)+':',url,sha+':'+ref(branch)]);},
  async fetch(branch){return run('fetch',['fetch','--no-tags',url,ref(branch)]);}
 };
}
module.exports={identity,authEnvironment,remote};
