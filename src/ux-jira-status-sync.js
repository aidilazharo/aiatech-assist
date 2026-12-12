'use strict';
const terminal=/^(cancelled|canceled|rejected|won't do|duplicate)$/i;
const review=/^(in review|ready for review|design review|awaiting approval|pending approval)$/i;
const done=/^(done|completed|closed|resolved)$/i;
function choose(options,phase){
 const matches=options.filter(t=>!terminal.test(t.to||'')&&(['approved','merged'].includes(phase)?t.statusCategory==='done'&&done.test(t.to||''):phase==='review'&&t.statusCategory!=='done'&&review.test(t.to||'')));
 return matches.length===1?matches[0]:null;
}
async function sync({entry,rootKey,phase,projectKey,accountId,read,transitions,move,validate,check=()=>{}}){
 if(!entry||entry.key===rootKey||entry.roleId!=='ux-designer'||!accountId||!['review','approved','merged'].includes(phase))throw Error('Verified UI/UX task and designer required.');
 const verify=issue=>{check();if(issue?.key!==entry.key||issue.fields?.project?.key!==projectKey||!validate(entry,issue))throw Error('Jira mapping changed for '+entry.key);return issue;};
 const f=verify(await read(entry.key)).fields,status=f.status?.name||'';
 if(terminal.test(status)||terminal.test(f.resolution?.name||''))throw Error('Cancelled Jira task preserved.');
 if(f.status?.statusCategory?.key==='done')return {from:status,to:status,changed:false};
 if(phase!=='merged'&&f.assignee?.accountId!==accountId)throw Error('Jira task is not assigned to the verified designer.');
 if(phase==='review'&&review.test(status))return {from:status,to:status,changed:false};
 const selected=choose(await transitions(entry.key),phase);
 if(!selected||!f.updated)throw Error('No unique Jira '+phase+' transition from '+status+' or missing task revision.');
 check();await move(entry.key,selected.id,f.updated);
 const after=verify(await read(entry.key)).fields;
 if((phase==='merged'?after.assignee?.accountId!==f.assignee?.accountId:after.assignee?.accountId!==accountId)||after.status?.name!==selected.to||['approved','merged'].includes(phase)&&after.status?.statusCategory?.key!=='done')throw Error('Jira transition not verified.');
 return {from:status,to:after.status.name,changed:true};
}
module.exports={choose,sync};
