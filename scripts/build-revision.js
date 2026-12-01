'use strict';
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const {parts,revisionSuffix}=require('../src/version-policy');
// Determine the revision from immutable first-parent source history, not build time.
function revisionFor(root,version){
 parts(version);
 const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:15000,maxBuffer:4*1024*1024}).trim();
 try{
  if(path.resolve(git('rev-parse','--show-toplevel'))!==path.resolve(root)||git('rev-parse','--is-shallow-repository')!=='false'||git('status','--porcelain','--untracked-files=no'))return '';
  const commits=git('log','--first-parent','--format=%H','HEAD','--','package.json').split(/\r?\n/).filter(Boolean);
  let boundary='';
  let verified=false;
  for(const sha of commits){
   const previous=JSON.parse(git('show',sha+':package.json')).version;
   if(previous!==version){verified=true;break;}
   boundary=sha;
  }
  // Refuse to invent a revision when the previous version boundary cannot be proved.
  if(!boundary||!verified)return '';
  const count=Number(git('rev-list','--first-parent','--count',boundary+'..HEAD','--','.',':(exclude)release',':(exclude)release/**'));
  return revisionSuffix(count);
 }catch{return '';}
}
if(require.main===module)process.stdout.write(revisionFor(path.resolve(__dirname,'..'),require('../package.json').version));
module.exports={revisionFor};
