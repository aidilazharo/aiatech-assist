'use strict';
const sync=require('./connected-sync-store');
const roster=require('./my-work-roster-cache');
// All remote projections are scoped to the exact saved Atlassian credential and mapping.
function binding(config,key,token){return roster.binding(config,key,token);}
// Store only a deliberately selected display projection, never authorization state.
function save(registry,projectId,{scope,binding:key,value,now=Date.now()}){
 return sync.writeProjection(registry,projectId,{scope,binding:key,value,now});
}
function read(registry,projectId,{scope,binding:key}){
 return sync.readProjection(registry,projectId,{scope,binding:key});
}
// Cached Jira issue details cannot offer edits, assignee controls or transitions.
function readOnlyIssue(value){
 return {...value,cached:true,coreEditable:{summary:false,description:false},editors:[],transitions:[],editError:'Cached read-only issue; reconnect and reload before editing.'};
}
module.exports={binding,save,read,readOnlyIssue};
