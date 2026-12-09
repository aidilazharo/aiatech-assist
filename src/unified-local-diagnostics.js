'use strict';
// Local-only diagnostic export. Never pass this report to a public issue sender.
// Read only bounded host-owned diagnostic records; never scan application source,
// credentials, environment variables, or raw request/response bodies.
const fs=require('node:fs/promises'),path=require('node:path');
const startup=require('./lib/startup-diagnostics');
const dev=require('./developer-diagnostic-report');
const architect=require('./architect-error-logs');
const ba=require('./ba-process-diagnostics');
const stack=require('./architect-stack-activity');
const dayPolicy=require('./diagnostic-local-day');
const PROJECT=/^[a-z0-9][a-z0-9_-]{0,109}$/i, BR=/^BR-\d{1,6}$/;
const LIMIT=12, FILE_LIMIT=20*1024*1024, SCAN_LIMIT=2000;
function clean(value,max=1200){
 // Redact BEFORE truncation. Quoted secrets and whole auth/cookie headers must
 // be removed before the older token-oriented filters see the remaining text.
 let text=String(value??'')
  .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'')
  .replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/g,'[REDACTED PRIVATE KEY]')
  .replace(/(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/)[^\s/@]+(?::[^\s/@]*)?@/g,'[REDACTED URL USERINFO]@')
  .replace(/([\"']?(?:authorization|proxy-authorization|cookie|set-cookie|password|passwd|[a-z0-9_-]*(?:token|secret|api[_-]?key|private[_-]?key|database[_-]?url|connection[_-]?string))[\"']?\s*[:=]\s*)(?:\"(?:\\.|[^\"\\\r\n])*\"|'(?:\\.|[^'\\\r\n])*'|[^\r\n]+)/gi,'$1[REDACTED]')
  .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]+/gi,'[REDACTED AUTH]')
  .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,'[REDACTED JWT]')
  .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[REDACTED EMAIL]')
  .replace(/(https?:\/\/[^\s?]+)\?[^\s]+/gi,'$1?[REDACTED QUERY]');
 // Apply the existing local diagnostics redactors in bounded blocks to avoid
 // startup.safe's per-field 12,000-character cap dropping later lines.
 text=dev.redact(architect.redact(text));
 text=text.split(/\r?\n/).map(line=>startup.safe(line)).join('\n');
 if(text.length>max)return '[Earlier output omitted; latest '+max+' characters]\n'+text.slice(-max);
 return text;
}
function field(name,value,max){return name+': '+clean(value,max);}
function section(name,value){return '\n========== '+name+' ==========\n'+(value||'(none recorded)')+'\n';}
function outcome(row){return row.redVerified&&!row.passed?'EXPECTED RED (verified)':row.passed===true?'PASS':row.passed===false?'FAIL':'UNKNOWN';}
function evidence(record){
 const rows=Array.isArray(record?.evidence)?record.evidence:[];
 const indexed=rows.map((row,index)=>({row,index})).filter(x=>x.row&&typeof x.row==='object');
 // Keep baseline failures even when newer retries or pass entries fill history.
 const failed=indexed.filter(x=>x.row.passed===false&&!x.row.redVerified);
 const selected=new Map([...failed.slice(-12),...indexed.slice(-10)].map(x=>[x.index,x]));
 return ['Test/build results retained: '+rows.length+'; selected: '+selected.size,
  ...[...selected.values()].sort((a,b)=>a.index-b.index).map(({row,index})=>[
   '#'+(index+1)+' '+outcome(row)+' '+clean(row.phase,60)+' / '+clean(row.operation,60)+' / '+clean(row.target,180),
   ...['at','command','cwd','failureCode','exitCode','signal','durationMs','timeoutMs','attemptCount','priorFailureCode','totalDurationMs'].filter(k=>row[k]!==undefined&&row[k]!==null).map(k=>field(k,row[k],500)),
   field('Failed assertions / stack trace',row.failureDetails||'(not recorded)',5000),
   field('Process stdout/stderr',row.logs||'(not recorded)',12000)
  ].join('\n'))].join('\n\n');
}
function recordText(record){
 return [ ...['projectId','brId','runId','revision','status','phase','updatedAt','approvalSha','baseSha','branch','worktree','model','lastFailedCriterion','retryCount','preflightCheckpoint','setupComplete','lastError','failureMessage'].filter(k=>record[k]!==undefined&&record[k]!==null).map(k=>field(k,record[k],k==='lastError'?3500:400)),
  'Checkpoint: '+(record.checkpoint?'recorded ('+Object.keys(record.checkpoint.files||{}).length+' file hashes; not revalidated during export)':'not recorded'),
  'Acceptance criteria: '+(Array.isArray(record.criteria)?record.criteria.map(c=>clean(c?.id,50)+'='+clean(c?.status,60)).join(', '):'not recorded'),
  evidence(record),
  'Repair attempts (latest 15):',
  ...(Array.isArray(record.repairHistory)?record.repairHistory:[]).slice(-15).map(r=>[r.at,r.phase,r.outcome,r.category,r.criterion,r.attempt,r.model,r.message].map(x=>clean(x,1000)).join(' | '))
 ].join('\n');
}
async function records(base,projectId){
 const root=path.join(base,'developer-tdd-evidence'),dir=path.join(root,projectId);
 for(const folder of [root,dir]){
  const stat=await fs.lstat(folder).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  if(!stat)return {items:[],note:'No saved TDD evidence directory.'};
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Unsafe diagnostic directory.');
 }
 const list=[];let omitted=0;
 for(const folder of [dir,path.join(dir,'runs')]){
  const st=await fs.lstat(folder).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  if(!st)continue;
  if(!st.isDirectory()||st.isSymbolicLink())throw Error('Unsafe diagnostic history directory.');
  const names=(await fs.readdir(folder)).filter(n=>folder===dir?/^BR-\d{1,6}\.json$/.test(n):/^BR-\d{1,6}-[a-zA-Z0-9_-]+\.json$/.test(n));
  if(names.length>SCAN_LIMIT){omitted+=names.length-SCAN_LIMIT;}
  for(const name of names.sort().slice(-SCAN_LIMIT)){
   const file=path.join(folder,name),s=await fs.lstat(file).catch(()=>null);
   if(!s?.isFile()||s.isSymbolicLink()||s.size>FILE_LIMIT){omitted++;continue;}
   list.push({file,brId:name.match(/^BR-\d{1,6}/)[0],mtime:s.mtimeMs,latest:folder===dir});
  }
 }
 list.sort((a,b)=>b.mtime-a.mtime||Number(b.latest)-Number(a.latest));
 const items=[],seen=new Set();
 // Read at most 2x the output limit; preserve recent failed runs even after a
 // new run replaces the latest BR pointer. Never output raw record JSON.
 for(const entry of list.slice(0,LIMIT*2)){
  if(items.length>=LIMIT)break;
  try{
   const s=await fs.lstat(entry.file);
   if(!s.isFile()||s.isSymbolicLink()||s.size>FILE_LIMIT){omitted++;continue;}
   const row=JSON.parse(await fs.readFile(entry.file,'utf8'));
   if(row.projectId!==projectId||row.brId!==entry.brId||!BR.test(row.brId)){omitted++;continue;}
   const key=row.brId+'|'+(row.runId||row.updatedAt||entry.file);
   if(seen.has(key))continue;seen.add(key);items.push(row);
  }catch{omitted++;}
 }
 return {items,note:'Latest distinct runs: '+items.length+'; candidate files: '+list.length+'; unsafe/unreadable or scan-limited files: '+omitted+'. Export limits: '+LIMIT+' runs, 20 MiB per source record; older runs may be omitted.'};
}
function todayRecord(row,day){
 if(!row)return null;
 const evidence=(Array.isArray(row.evidence)?row.evidence:[]).filter(x=>dayPolicy.includes(day,x?.at));
 const repairHistory=(Array.isArray(row.repairHistory)?row.repairHistory:[]).filter(x=>dayPolicy.includes(day,x?.at));
 const updated=dayPolicy.includes(day,row.updatedAt||row.createdAt||row.startedAt);
 if(!updated&&!evidence.length&&!repairHistory.length)return null;
 return {...row,evidence,repairHistory,lastError:repairHistory.length?repairHistory.at(-1).message:undefined,failureMessage:updated&&row.failureMessage?row.failureMessage:undefined};
}
async function createReport({base,projectId='',project={},live=null,server=null,ledger='',day=dayPolicy.localDay(),readRecords=records,readBA=ba.read,readStack=stack.read,readArchitect=(id,filter)=>architect.get(id,'all',filter)}={}){
 const out=['ATGV AIATECH Assist — Unified Troubleshooting Log (local/private)',
  'Report date: '+day.date+' ('+day.timezone+', UTC offset '+day.offsetMinutes+' minutes). Current day only; earlier stored recovery history is unchanged.',
  field('Exported',new Date().toISOString()),field('Runtime',process.platform+'/'+process.arch+' Node '+process.version),
  'Includes bounded diagnostics, not raw source files or environment variables. Process output can contain project data; inspect before sharing. Public issue submission remains a separate metadata-only report.'];
 if(PROJECT.test(projectId)){
  out.push(section('ACTIVE PROJECT SNAPSHOT',[
   field('Project',projectId),field('Technology stack',project.techStackId||'unknown'),
   field('Approved stack SHA',project.techStackPrepared?.sha||'not recorded'),field('Prepared branch',project.techStackPrepared?.branch||'not recorded'),
   field('Prepared checkout',project.techStackPrepared?.root||'not recorded'),field('Active BR',live?.projectId===projectId?live.brId:'not recorded')
  ].join('\n')));
  const capture=async(title,load)=>{try{out.push(section(title,await load()));}catch(e){out.push(section(title,'Unavailable: '+clean(e?.code||e?.message||'read failed',300)));}};
  await capture('DEVELOPER TEST / BUILD / RECOVERY EVIDENCE',async()=>{
   const found=await readRecords(base,projectId);
   const current=live?.projectId===projectId&&BR.test(live.brId)?todayRecord(live,day):null;
   const items=found.items.filter(row=>row.projectId===projectId&&BR.test(row.brId)).map(row=>todayRecord(row,day)).filter(Boolean);
   // A live run can have new results not yet persisted. Include it separately.
   return 'Current-day saved runs included: '+items.length+'. '+found.note+'\n'+(current?section('LIVE DEVELOPER RUN',recordText(current)):'')+items.map(row=>section('SAVED DEVELOPER RUN '+row.brId,recordText(row))).join('\n');
  });
  await capture('CURRENT OWNED APPLICATION SERVER',async()=>server?.owned===true?[
   field('Running',server.running),field('PID',server.pid),field('Working directory',server.cwd),field('Exit code',server.exitCode),field('Signal',server.signal),field('Local server stdout/stderr (timestamped current-day lines only)',dayPolicy.datedLines(day,server.logs)||'No date-attributed server output; undated output excluded.',24000)
  ].join('\n'):'No server proven to belong to this project/BR. Unrelated server output excluded.');
  await capture('SOLUTION ARCHITECT PERSISTENT STACK ACTIVITY',async()=>clean(dayPolicy.datedLines(day,(await readStack(base,projectId))?.content),90000));
  await capture('SOLUTION ARCHITECT RECENT ERROR DETAILS',async()=>clean((await readArchitect(projectId,stamp=>dayPolicy.includes(day,stamp)))?.content,90000));
  await capture('BUSINESS ANALYST PROCESS EVENTS',async()=>{
   const events=(await readBA(base,projectId)).filter(row=>dayPolicy.includes(day,row.at));
   return 'Retained events: '+events.length+'; showing latest 150.\n'+events.slice(-150).map(row=>[row.at,row.stage,row.action,row.status,row.step,row.key,row.durationMs,row.details].map(v=>clean(v,800)).join(' | ')).join('\n');
  });
 }else out.push('No active project: project-specific diagnostics unavailable.');
 // The ledger already performs its own redaction; run the stronger local
 // redactor over each line without dropping its event chronology.
 out.push(section('UNIFIED WORKFLOW EVENT HISTORY',clean(ledger,4*1024*1024)));
 return out.join('\n')+'\n';
}
module.exports={createReport,records,clean,evidence,recordText,todayRecord};
