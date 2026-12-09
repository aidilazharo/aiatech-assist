'use strict';
// Persistent host-only diagnostic ledger for prerequisite installation,
// environment detection and existing project opening. No shell is executed.
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const MAX_BYTES=2*1024*1024;
const FILE='atgv-startup-unified-diagnostics.log';
let appendChain=Promise.resolve();
function safe(value){
 return String(value??'')
  .replace(/(authorization\s*[:=]\s*)(?:Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]+/gi,'$1[REDACTED]')
  .replace(/(authorization|token|password|secret|apikey|api[_ -]?key)(\s*[:=]\s*)([^\s;,&]+)/gi,'$1$2[REDACTED]')
  .replace(/(https?:\/\/)([^/\s:@]+):([^@\s/]+)@/gi,'$1[REDACTED]@')
  .replace(/\b(?:github_pat_[A-Za-z0-9_]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|ATATT[A-Za-z0-9._-]{12,})\b/g,'[REDACTED_CREDENTIAL]')
  .replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]+/gi,'Bearer [REDACTED]')
  .replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/g,'[REDACTED_PRIVATE_KEY]')
  .replace(/\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{12,}|xox[baprs]-[A-Za-z0-9-]{12,})\b/g,'[REDACTED_CREDENTIAL]')
  .replace(/(["']?(?:authorization|token|password|secret|apikey|api[_ -]?key|client_secret)["']?\s*[:=]\s*)["'][^"'\r\n]*["']/gi,'$1[REDACTED]')
  .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[REDACTED_EMAIL]')
  .replace(/(https?:\/\/[^\s?]+)\?[^\s]+/gi,'$1?[REDACTED_QUERY]')
  .slice(0,12000);
}
function normalize(entry={}){
 const allowed=['stage','tool','status','command','detail','output','exitCode','signal','detectedVersion','detectionSource','projectId','durationMs','operationId','roleId','brId','jiraKey','phase','dataSource','retryCount','itemCount','outputPath','errorCode'];
 const manifest=require('../../package.json'),build=manifest.atgvBuild||{};
 const result={time:new Date().toISOString(),extensionVersion:manifest.version,platform:process.platform,sourceSha:/^[a-f0-9]{40}$/.test(String(build.sourceSha||''))?build.sourceSha:'unavailable',buildContentSha256:/^[a-f0-9]{64}$/.test(String(build.contentSha256||''))?build.contentSha256:'unavailable'};
 for(const key of allowed)if(entry[key]!==undefined&&entry[key]!==null)
  result[key]=typeof entry[key]==='number'?entry[key]:safe(entry[key]);
 return result;
}
function filename(base){if(!base||typeof base!=='string')throw Error('ATGV diagnostic storage directory unavailable.');return path.join(base,FILE);}
async function write(base,event){
 const target=filename(base);
 await fs.mkdir(path.dirname(target),{recursive:true});
 const data=JSON.stringify(normalize(event))+'\n';
 await fs.appendFile(target,data,{mode:0o600});
 const stat=await fs.stat(target);
 if(stat.size>MAX_BYTES){
  const raw=await fs.readFile(target,'utf8');
  const lines=raw.split('\n').filter(Boolean);
  const kept=[];let bytes=0;
  for(let i=lines.length-1;i>=0;i--){const count=Buffer.byteLength(lines[i]+'\n');if(bytes+count>MAX_BYTES*0.75)break;bytes+=count;kept.unshift(lines[i]);}
  await fs.writeFile(target,kept.join('\n')+'\n',{mode:0o600});
 }
 return target;
}
function append(base,event){
 const pending=appendChain.catch(()=>{}).then(()=>write(base,event));
 appendChain=pending;
 return pending;
}
async function report(base,{day=require('../diagnostic-local-day').localDay()}={}){
 await appendChain.catch(()=>{});
 let lines;
 try{lines=(await fs.readFile(filename(base),'utf8')).trim().split('\n').filter(Boolean).map(line=>{
  try{return JSON.parse(line);}catch{return {stage:'diagnostic',status:'corrupted',detail:'A diagnostic entry could not be parsed.'};}
 });}
 catch(e){if(e.code!=='ENOENT')throw e;lines=[];}
 const retained=lines.length;
 lines=lines.filter(row=>require('../diagnostic-local-day').includes(day,row.time));
 const header=[
  'ATGV AIATECH Assist — Unified Startup, Prerequisite, Project Opening and BA Publication Diagnostics',
  'Report date: '+day.date+' ('+day.timezone+', UTC offset '+day.offsetMinutes+' minutes)',
  'Current calendar day only; '+(retained-lines.length)+' earlier, later or undated events excluded. Stored history is unchanged.',
  'Exported: '+new Date().toISOString(),
  'Platform: '+process.platform+' / '+os.release(),
  'Includes startup, connections, BA publication, shared role inventory, UI/UX, Developer and other SDLC workflow stages.',
  'Installed source SHA: '+normalize().sourceSha+' · content SHA256: '+normalize().buildContentSha256,
  'Secrets are not collected. Review the report before sharing.',
  ''
 ];
 if(!lines.length)header.push('No startup diagnostic events recorded yet.');
 else {
  const failures=lines.filter(row=>/^(?:failed|failure|error|timeout|denied|unreachable|needs-attention|blocked|corrupted)$/i.test(String(row.status||'')));
  header.push('Retained events: '+lines.length+'; recorded failure events: '+failures.length+' (history rotates; counts are not unique incidents).','Recent failure index (latest 20):');
  for(const row of failures.slice(-20))header.push([row.time,row.tool||row.stage,row.projectId,row.brId,row.phase,row.errorCode,row.detail].filter(Boolean).map(v=>safe(v).replace(/[\r\n]+/g,' ').slice(0,600)).join(' | '));
  header.push('');
 }
 for(let i=0;i<lines.length;i++){
  const event=lines[i];
  header.push('========== EVENT '+(i+1)+' / '+lines.length+' ==========');
  for(const [k,v] of Object.entries(event))header.push(k+': '+safe(v));
  header.push('');
 }
 return header.join('\n')+'\n';
}
// The Start page shows only connection events from the same retained, private
// ledger. Never expose raw HTTP response bodies, request headers or PATs.
const CONNECTION_STAGES=new Set(['connection-check','connection-result','connection-error']);
async function connectionEvents(base,{limit=80}={}){
 await appendChain.catch(()=>{});
 let raw;
 try{raw=await fs.readFile(filename(base),'utf8');}
 catch(error){if(error.code==='ENOENT')return [];throw error;}
 const found=[];
 for(const line of raw.split('\n')){
  if(!line.trim())continue;
  let item;try{item=JSON.parse(line);}catch{continue;}
  if(!CONNECTION_STAGES.has(item?.stage))continue;
  // Successful verification clears the active connection log; the unified audit ledger remains intact.
  if(item.stage==='connection-result'&&item.status==='verified'){found.length=0;continue;}
  const clean={
   time:safe(item.time).slice(0,40),tool:safe(item.tool||'Connections').slice(0,80),
   status:safe(item.status||'unknown').slice(0,35),
   detail:safe(item.detail||'').slice(0,450),
   host:safe(item.detectionSource||'').slice(0,150),
   durationMs:Number.isFinite(item.durationMs)?Math.max(0,Math.round(item.durationMs)):null
  };
  found.push(clean);
 }
 return found.slice(-Math.max(1,Math.min(200,Number(limit)||80))).reverse();
}
async function connectionReport(base){
 const events=(await connectionEvents(base,{limit:200})).reverse();
 const header=['ATGV AIATECH Assist — Jira, Confluence & GitHub Connection Diagnostics',
  'Exported: '+new Date().toISOString(),
  'Only diagnostic metadata is recorded. Authentication tokens, passwords, headers, response bodies and account email are excluded.',
  'Connection events since the last successful verification; earlier events remain in the unified startup log.',
  ''];
 for(const row of events)header.push(
  '['+row.time+'] '+row.tool+' | '+row.status.toUpperCase()+
  (row.host?' | '+row.host:'')+(row.durationMs===null?'':' | '+row.durationMs+' ms')+
  '\n'+row.detail+'\n'
 );
 if(!events.length)header.push('No connection checks or errors recorded yet.');
 return header.join('\n')+'\n';
}
module.exports={append,report,filename,safe,normalize,connectionEvents,connectionReport};
