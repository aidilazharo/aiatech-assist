'use strict';
// One-time admin migration, never imported by extension or workers.
// Dry-run unless --apply is explicitly supplied. Stop all writers first.
const {readJsonBlock}=require('../src/confluence-json-record');
const {specFor,convertPage}=require('../src/confluence-json-migration');
const clients=require('../src/clients');
async function migrate({config,token,spaceId,apply=false,api=clients,log=console.log}){
 if(!/^\d+$/.test(String(spaceId))||!token)throw Error('An explicit numeric space ID and authorized token are required.');
 const site=api.baseConfluence(config),root=site+'/api/v2/spaces/'+spaceId+'/pages';
 const auth={token,basicEmail:String(config.get('jira.email')||'').trim()};
 let next=root+'?limit=100&status=current',seen=new Set(),ids=new Set(),pages=[];
 while(next){
  if(seen.has(next)||seen.size>=10000)throw Error('Incomplete or cyclic page listing; no changes made.');
  seen.add(next);const listing=await api.requestJson(next,auth);
  if(!Array.isArray(listing.results))throw Error('Incomplete page listing; no changes made.');
  for(const item of listing.results){
   if(!specFor(item.title))continue;
   const id=String(item.id);
   if(!/^\d+$/.test(id)||ids.has(id))throw Error('Invalid or duplicate page identity; no changes made.');
   ids.add(id);const page=await api.getConfluencePage(config,token,id);
   if(String(page.id)!==id||page.title!==item.title)throw Error('Page identity changed during scan; no changes made.');
   let plan;
   try{plan=convertPage(page,spaceId);}catch{throw Error('Preflight failed for page '+id+'; no changes made. Verify page identity, schema and record format.');}
   pages.push({page,plan});
  }
  const link=listing._links?.next;
  if(!link){next=null;continue;}
  const u=new URL(link,next);
  if(u.origin!==new URL(root).origin||u.pathname!==new URL(root).pathname)throw Error('Untrusted pagination link; no changes made.');
  next=u.toString();
 }
 const planned=pages.filter(x=>x.plan.status==='migrate');
 log(JSON.stringify({mode:apply?'apply':'dry-run',spaceId:String(spaceId),managed:pages.length,alreadyJson:pages.length-planned.length,toMigrate:planned.length}));
 if(!apply)return {migrated:0,planned:planned.length};
 let migrated=0;
 for(const {page,plan} of planned){
  const current=await api.getConfluencePage(config,token,page.id);
  if(String(current.id)!==String(page.id)||current.version?.number!==page.version.number||current.title!==page.title||String(current.spaceId)!==String(spaceId)||current.status!=='current'||current.body?.storage?.value!==page.body.storage.value)throw Error('Page '+page.id+' changed after preflight; stop writers and rerun. Completed pages remain converted.');
  await api.writeConfluence(config,token,{pageId:String(page.id),spaceId:String(spaceId),title:page.title,bodyHtml:plan.bodyHtml,version:page.version.number});
  const verified=await api.getConfluencePage(config,token,page.id);
  if(String(verified.id)!==String(page.id)||verified.title!==page.title||String(verified.spaceId)!==String(spaceId)||verified.version?.number!==page.version.number+1||verified.status!=='current'||readJsonBlock(verified.body?.storage?.value,plan.spec.marker,plan.spec.max)!==plan.raw)throw Error('Post-write verification failed for page '+page.id+'; inspect page history before retrying.');
  migrated++;log(JSON.stringify({pageId:String(page.id),status:'verified-json'}));
 }
 log(JSON.stringify({migrated,remaining:0}));return {migrated,planned:planned.length};
}
async function main(){
 const args=process.argv.slice(2);
 if(args.some(a=>a!=='--apply')||args.length>1)throw Error('Usage: node scripts/migrate-confluence-json.js [--apply]');
 const url=new URL(process.env.ATGV_CONFLUENCE_URL||'');
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!['/','/wiki','/wiki/'].includes(url.pathname))throw Error('Use an explicit HTTPS Confluence site URL.');
 const spaceId=process.env.ATGV_CONFLUENCE_SPACE_ID;
 const values={'jira.baseUrl':url.origin,'confluence.baseUrl':url.origin+'/wiki','jira.email':process.env.ATGV_ATLASSIAN_EMAIL||''};
 const config={get:key=>values[key]||''};
 await migrate({config,token:process.env.ATGV_ATLASSIAN_TOKEN,spaceId,apply:args.includes('--apply')});
}
if(require.main===module)main().catch(error=>{console.error('Migration stopped:',error.status?'HTTP '+error.status:'See dry-run and verify configuration, page history, and permissions.');process.exitCode=1;});
module.exports={convertPage,migrate};
