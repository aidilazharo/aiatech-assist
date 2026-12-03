'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const auth=require('../src/github-handoff-auth');
const owner='example',name='project',token='test-token-not-real',url=auth.identity(owner,name),sha='a'.repeat(40),branch='tech-stack/custom-v1';
function fixture({mismatch=false,fail=false}={}){
 const calls=[];
 const execute=async(bin,args,opts)=>{
  calls.push({bin,args,opts});
  if(args[0]==='remote')return {stdout:mismatch&&args.includes('--push')?'https://github.com/other/project.git':url};
  if(args.includes('--get-url'))return {stdout:url};
  if(fail)throw Object.assign(Error('secret '+token),{stderr:'fatal: could not read Username for https://github.com; '+token});
  return {stdout:args[0]==='ls-remote'?sha+'\trefs/heads/'+branch+'\n':''};
 };
 return {calls,execute};
}
test('PAT is scoped to GitHub repository and excluded from args and persistent config',async()=>{
 const f=fixture(),remote=await auth.remote('/fixture',{owner,name,token},{execute:f.execute});
 assert.equal(await remote.sha(branch),sha);
 await remote.publish(branch,sha);await remote.fetch(branch);
 const network=f.calls.filter(c=>!c.args.includes('--get-url')&&c.args[0]!=='remote');
 assert.equal(network.length,3);
 for(const c of network){
  assert.ok(c.args.includes(url));assert.ok(!JSON.stringify(c.args).includes(token));
  assert.equal(c.opts.env.GIT_TERMINAL_PROMPT,'0');
  assert.ok(Object.values(c.opts.env).includes('Authorization: Basic '+Buffer.from('x-access-token:'+token).toString('base64')));
 }
 assert.ok(network[1].args.includes('--force-with-lease=refs/heads/'+branch+':'));
});
test('Reject mismatched push origin before authenticated Git operations',async()=>{
 const f=fixture({mismatch:true});
 await assert.rejects(auth.remote('/fixture',{owner,name,token},{execute:f.execute}),/origin differs/);
 assert.equal(f.calls.length,3);
});
test('Do not emit secret or raw subprocess diagnostics',async()=>{
 const f=fixture({fail:true}),r=await auth.remote('/fixture',{owner,name,token},{execute:f.execute});
 await assert.rejects(r.publish(branch,sha),e=>/Git authentication failed/.test(e.message)&&!e.message.includes(token));
});
test('Disable inherited tracing and Git command overrides',()=>{
 const env=auth.authEnvironment(url,token,{GIT_TRACE_CURL:'1',GIT_CONFIG_PARAMETERS:'bad',GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'bad',GIT_CONFIG_VALUE_0:'bad'});
 assert.equal(env.GIT_TRACE_CURL,undefined);assert.equal(env.GIT_CONFIG_PARAMETERS,undefined);
 assert.equal(env.GIT_CONFIG_KEY_0,'credential.helper');
 assert.throws(()=>auth.authEnvironment(url,'',{}),/Connect a valid GitHub/);
});
