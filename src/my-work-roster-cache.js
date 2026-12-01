'use strict';
const sync=require('./connected-sync-store');
const {sha}=require('./utils');
const {baseAtlassian}=require('./clients');
const scope='my-work-roster';
// Bind the display-only projection to the exact project, endpoint and saved credential.
function binding(config,key,token){
 if(!token)throw Error('Saved Atlassian credential required to read the roster cache.');
 return sha(JSON.stringify([baseAtlassian(config),key,String(config.get('jira.email')||'').trim().toLowerCase(),String(config.get('confluence.baseUrl')||''),String(config.get('confluence.spaceKey')||''),String(config.get('confluence.spaceId')||''),token]));
}
function read(registry,projectId,key){
 return sync.readProjection(registry,projectId,{scope,binding:key});
}
// Only replace membership with a complete remote roster; preserve cached task and version labels when their independent refresh fails.
function save(registry,projectId,key,result){
 if(!Array.isArray(result?.rows)||result.registryWarning)return false;
 const prior=read(registry,projectId,key);
 const old=new Map((prior?.value?.rows||[]).map(row=>[row.id,row]));
 const rows=result.rows.map(row=>{
  const previous=old.get(row.id);
  return {...row,...(result.assignmentWarning&&previous?{tasks:previous.tasks}:{}),...(result.versionWarning&&previous?{atgvVersion:previous.atgvVersion,atgvVersionReportedAt:previous.atgvVersionReportedAt}:{})};
 });
 const {pageId,spaceKey,updatedAt,databaseId,assignmentWarning,versionWarning}=result;
 sync.writeProjection(registry,projectId,{scope,binding:key,value:{rows,pageId,spaceKey,updatedAt,databaseId,assignmentWarning,versionWarning}});
 return true;
}
module.exports={binding,read,save};
