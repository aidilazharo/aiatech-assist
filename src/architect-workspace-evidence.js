'use strict';
const {isPocPath}=require('./project-poc-policy');
// Read committed repository evidence only. No source execution, network, secrets,
// working-tree edits or guessed architecture relationships.
const {execFile}=require('node:child_process'),{promisify}=require('node:util'),p=require('node:path');
const run=promisify(execFile);
const SHA=/^[a-f0-9]{40}$/;
const cap=100;
const allowed=file=>typeof file==='string'&&!isPocPath(file)&&file.length<=240&&!/[\x00-\x1f\\:]/.test(file)&&!file.startsWith('/')&&file.split('/').every(part=>part&&part!=='.'&&part!=='..'&&!/^(?:node_modules|vendor|dist|build|coverage|\.git|\.env.*|secrets?|credentials?|tokens?|passwords?)(?:$|[._-])/i.test(part));
function classify(paths){
 const sections={system:[],database:[],api:[],security:[],deployment:[],readiness:[]};
 const manifests=[];
 const add=(key,file)=>{if(sections[key].length<cap)sections[key].push(file);};
 for(const file of paths.filter(allowed)){
  const base=p.posix.basename(file);
  if(/^(package\.json|pom\.xml|build\.gradle(?:\.kts)?|.*\.csproj|pyproject\.toml|requirements\.txt|go\.mod|Cargo\.toml)$/i.test(base)){manifests.push(file);add('system',file);}
  if(/(?:^|\/)(?:migrations?|schemas?|entities|models|prisma)(?:\/|$)|(?:schema\.prisma|\.sql)$/i.test(file))add('database',file);
  if(/(?:^|\/)(?:api|routes?|controllers?|integrations?)(?:\/|$)|(?:openapi|swagger|controller|routes?)\.(?:json|ya?ml|ts|js|py|java|cs)$/i.test(file))add('api',file);
  if(/(?:^|\/)(?:auth|authentication|authorization|security|guards?|permissions?)(?:\/|$)|(?:auth|security|guard|permission|policy)[._-]/i.test(file))add('security',file);
  if(/(?:^|\/)(?:\.github\/workflows|\.gitlab|helm|k8s|kubernetes|terraform|deployment|deployments)(?:\/|$)|(?:^|\/)(?:Dockerfile(?:\.[\w-]+)?|(?:docker-)?compose\.ya?ml|Jenkinsfile|azure-pipelines\.ya?ml|\.gitlab-ci\.yml)$/i.test(file))add('deployment',file);
  if(/(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|go\.sum|poetry\.lock|(?:tests?|__tests__|specs?)(?:\/|$))|\.(?:test|spec)\.[\w]+$/i.test(file))add('readiness',file);
 }
 return {sections,manifests:manifests.slice(0,30),truncated:manifests.length>30||Object.values(sections).some(x=>x.length>=cap)};
}
function component(file,manifest){
 const base=p.posix.basename(file),path=p.posix.dirname(file);
 if(base==='package.json'){
  const deps={...manifest?.dependencies,...manifest?.devDependencies};
  const detected=[['@nestjs/core','NestJS','Backend'],['next','Next.js','Web application'],['@angular/core','Angular','Frontend'],['react','React','Frontend'],['vue','Vue','Frontend'],['svelte','Svelte','Frontend'],['express','Express','Backend'],['fastify','Fastify','Backend']].filter(([key])=>Object.hasOwn(deps,key));
  return {path,name:detected.map(x=>x[1]).join(' / ')||'Node.js package',role:[...new Set(detected.map(x=>x[2]))].join(' / ')||'Application package'};
 }
 const name=/\.csproj$/i.test(base)?'.NET project':/pom\.xml|build\.gradle/i.test(base)?'Java / JVM project':/pyproject|requirements/i.test(base)?'Python project':base==='go.mod'?'Go module':'Rust project';
 return {path,name,role:'Application manifest'};
}
async function inspect(root,{developerGit=require('./developer-git'),git=async(root,args)=>(await run('git',['-C',root,...args],{timeout:15000,maxBuffer:2*1024*1024,windowsHide:true,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}})).stdout}={}){
 const repo=await developerGit.repository(root);
 if(!SHA.test(repo.sha))throw Error('A committed repository revision is required.');
 const tree=await git(repo.root,['ls-tree','-r','-z','--name-only',repo.sha]);
 const paths=String(tree).split('\0').filter(Boolean),evidence=classify(paths),components=[];
 for(const file of evidence.manifests){
  let manifest=null;
  if(p.posix.basename(file)==='package.json'){
   try{const size=Number(await git(repo.root,['cat-file','-s',repo.sha+':'+file]));if(size>=0&&size<=262144)manifest=JSON.parse(await git(repo.root,['show',repo.sha+':'+file]));}catch{}
  }
  components.push(component(file,manifest));
 }
 const latest=await developerGit.repository(root);
 if(latest.sha!==repo.sha||latest.root!==repo.root)throw Error('Repository changed during architecture inspection.');
 return {schema:1,sha:repo.sha,branch:repo.branch,clean:latest.clean===true,scannedAt:new Date().toISOString(),components,sections:evidence.sections,truncated:evidence.truncated};
}
module.exports={inspect,classify,component};
