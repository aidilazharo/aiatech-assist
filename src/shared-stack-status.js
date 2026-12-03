'use strict';
// Portable project milestones, not a substitute for local runtime or approval gates.
// No machine paths, local URLs, dependency files or credentials are shared.
const ID=/^[a-z][a-z0-9-]{0,48}$/;
const SHA=/^[a-f0-9]{40}$/;
function snapshot(project={}){
 const stackId=String(project.techStackId||''),p=project.techStackPrepared;
 if(!ID.test(stackId))return {stackId:'',sha:'',saved:false,tested:false,server:false,approved:false,published:false};
 const saved=p?.stackId===stackId&&SHA.test(String(p.sha||''));
 const sha=saved?p.sha:'';
 const matches=proof=>saved&&proof?.stackId===stackId&&proof.sha===sha&&proof.root===p.root;
 const v=project.techStackValidation,a=project.techStackApproval,s=project.techStackServerVerification,c=project.techStackCustomPreview;
 const tested=!!(matches(v)&&v.status==='tested');
 const server=!!(matches(s)&&s.status==='verified'&&s.branch===p.branch||stackId==='custom'&&matches(c)&&c.status==='verified'&&c.mockOnly===true&&c.branch===p.branch);
 const approved=!!(matches(a)&&a.status==='approved'&&a.approvedBy);
 const published=!!(saved&&p.remotePushed===true);
 return {stackId,sha,saved:!!saved,tested,server,approved,published};
}
function event(value,handoff){
 const flags=['saved','tested','server','approved','published'].filter(k=>value[k]);
 return {type:'technology_stack',subject:'STACK',title:value.stackId||'not-configured',revision:value.sha,status:flags.join(',')||'pending',role:'solution-architect',...(handoff?{handoff}:{})};
}
function decode(record){
 if(!record||record.subject!=='STACK'||record.type!=='technology_stack')return null;
 const stackId=record.title==='not-configured'?'':String(record.title||'');
 if(stackId&&!ID.test(stackId))return null;
 const sha=String(record.revision||''),flags=String(record.status||'').split(',');
 if(flags.some(x=>!['saved','tested','server','approved','published','pending'].includes(x)))return null;
 const saved=!!(stackId&&SHA.test(sha)&&flags.includes('saved'));
 return {id:String(record.id||''),stackId,sha:saved?sha:'',saved,tested:saved&&flags.includes('tested'),server:saved&&flags.includes('server'),approved:saved&&flags.includes('approved'),published:saved&&flags.includes('published'),at:String(record.at||''),actor:String(record.actorName||'')};
}
function same(a,b){return ['stackId','sha','saved','tested','server','approved','published'].every(k=>a?.[k]===b?.[k]);}
// Do not let a different machine's empty or stale local project replace shared
// evidence. Explicit changes may publish only from the baseline observed before
// the action, or from a matching local revision; resets require a matching revision.
function mayPublish(before,remote,after,{explicit=false}={}){
 if(!remote)return !!(after.saved||explicit&&after.stackId);
 if(!explicit||same(remote,after))return false;
 if(!same(before,remote))return false;
 return true;
}
module.exports={snapshot,event,decode,same,mayPublish};
