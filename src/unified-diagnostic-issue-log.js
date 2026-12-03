'use strict';
// Preserve all event positions but never export arbitrary text or identifiers to a public issue.
const stages=new Set('connection-check connection-result connection-error readiness-scan project-opening prerequisite-install prerequisite-consent ba-workflow ba-preparation ba-publication ba-post-publication sdlc-workflow project-artifacts diagnostic'.split(' '));
const statuses=new Set('ok verified error failed failure timeout unreachable denied complete completed started running progress cancelled paused rejected prompted opened manual handler-returned corrupted deferred incomplete'.split(' '));
const roles=new Set('business-analyst project-manager solution-architect ux-designer software-developer uat-tester'.split(' '));
const tools=new Set(['Preparing BR locally, then synchronizing','Mapping source BR sections','Preparing conditional draft rules','Checking local draft readiness','Generating individual BRs','Approved and Publish','Review Order & Dependencies with AI','roleJiraIssues','roleAiReview','uxPipelineGenerate','Jira API','Confluence API','Jira runtime','Confluence runtime','GitHub runtime']);
const phases=new Set('start finish published-br-verification shared-visibility dropdown-delivered selected-br-verification design-source'.split(' '));
function classify(value){
 const text=String(value||'');
 if(/Automatic BA AI recovery exhausted/i.test(text))return 'BA_AI_RECOVERY_EXHAUSTED';
 if(/timeout|timed out|ETIMEDOUT/i.test(text))return 'TIMEOUT';
 if(/ENOTFOUND|ECONNRESET|ECONNREFUSED|network error/i.test(text))return 'CONNECTION_FAILURE';
 if(/invalid JSON|malformed JSON/i.test(text))return 'INVALID_JSON';
 if(/published BR mapping/i.test(text))return 'BR_MAPPING_MISSING';
 const http=text.match(/\bHTTP\s+([1-5]\d\d)\b/i);if(http)return 'HTTP_'+http[1];
 return '';
}
function publicLog(report){
 if(typeof report!=='string')throw Error('Invalid unified report.');
 const result=['ATGV unified diagnostic event history (public-safe export)','Free-text details, private identifiers, paths and credentials excluded.'];
 let event=null,index=0;
 const flush=()=>{if(event){result.push('EVENT '+(++index)+' '+JSON.stringify(event));event=null;}};
 for(const line of report.split(/\r?\n/)){
  if(/^========== EVENT \d+ \/ \d+ ==========$/.test(line)){flush();event={};continue;}
  if(!event)continue;
  const split=line.indexOf(': ');if(split<0)continue;
  const key=line.slice(0,split),value=line.slice(split+2);
  if(key==='time'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value))event.time=value;
  else if(key==='extensionVersion'&&/^\d{1,2}\.\d{1,2}\.\d{1,2}$/.test(value))event.version=value;
  else if(key==='platform'&&['win32','darwin','linux'].includes(value))event.platform=value;
  else if(key==='stage')event.stage=stages.has(value)?value:'other';
  else if(key==='status')event.status=statuses.has(value)?value:'other';
  else if(key==='tool'&&tools.has(value))event.tool=value;
  else if(key==='phase'&&phases.has(value))event.phase=value;
  else if(key==='roleId'&&roles.has(value))event.role=value;
  else if(['durationMs','retryCount','itemCount'].includes(key)&&/^\d{1,12}$/.test(value))event[key]=Number(value);
  else if(key==='detail'||key==='errorCode'){const code=classify(value);if(code)event.errorCode=code;}
 }
 flush();
 if(!index)result.push('No diagnostic events recorded.');
 return result.join('\n')+'\n';
}
function parts(report,limit=48000){
 const lines=publicLog(report).trimEnd().split('\n'),chunks=[];let current='';
 for(const line of lines){if(current&&current.length+line.length+1>limit){chunks.push(current);current='';}current+=line+'\n';}
 if(current)chunks.push(current);
 return chunks.map((text,i)=>'### atgv-unified-diagnostics.log (part '+(i+1)+' of '+chunks.length+')\n\n'+String.fromCharCode(96).repeat(3)+'text\n'+text+String.fromCharCode(96).repeat(3));
}
module.exports={publicLog,parts};
