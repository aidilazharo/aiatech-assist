'use strict';
const ledger=require('./ba-shared-number-ledger');
const {verifyIdentity}=require('./ba-independent-intake');
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]*$/.test(x);
const sequence=x=>Number.isSafeInteger(x)&&x>=0;
// Read all visible issues, not just Epics or the first page. Historical
// numbers that were deleted or hidden must be included in the admin floor.
async function visibleFloor({request,site,auth,projectId,projectKey,check=()=>{}}){
 if(!numeric(projectId)||!/^[A-Z][A-Z0-9_]{1,20}$/.test(projectKey))throw Error('Invalid Jira project identity.');
 let token='',max=0;const tokens=new Set(),keys=new Set();
 for(let i=0;i<1000;i++){
  check();
  const data={jql:'project = "'+projectKey+'" ORDER BY key ASC',fields:['project','summary'],maxResults:100};
  if(token)data.nextPageToken=token;
  const result=await request(site+'/rest/api/3/search/jql',{...auth,method:'POST',data});check();
  if(!Array.isArray(result?.issues)||result.issues.length>100)throw Error('Invalid Jira inventory.');
  for(const issue of result.issues){
   if(typeof issue.key!=='string'||!new RegExp('^'+projectKey+'-[1-9][0-9]*$').test(issue.key)||keys.has(issue.key)||
    String(issue.fields?.project?.id)!==projectId||issue.fields?.project?.key!==projectKey||typeof issue.fields.summary!=='string')
    throw Error('Unverified or duplicate Jira inventory issue.');
   keys.add(issue.key);
   const match=/^\s*BR-(\d+)\b/i.exec(issue.fields.summary);
   if(match){const n=Number(match[1]);if(!sequence(n))throw Error('Jira BR number exceeds safe range.');max=Math.max(max,n);}
  }
  if(result.isLast===true){if(result.nextPageToken)throw Error('Contradictory Jira pagination.');return max;}
  if(!result.nextPageToken){
   if(result.isLast===false||result.issues.length===100)throw Error('Incomplete Jira inventory.');
   return max;
  }
  if(typeof result.nextPageToken!=='string'||tokens.has(result.nextPageToken))throw Error('Repeated or invalid Jira inventory cursor.');
  token=result.nextPageToken;tokens.add(token);
 }
 throw Error('Jira inventory exceeded the safe page limit.');
}
async function provision({projectScope,spaceId,actor,identity,verifyAdmin,listPages,readPage,createPage,readFloor,historicalFloor,confirmed,check=()=>{}}){
 if(confirmed!==true||!sequence(historicalFloor)||typeof verifyAdmin!=='function')throw Error('Explicit administrator cutover and verified historical number floor required.');
 const verify=async()=>{check();if(verifyIdentity(await identity())!==actor||await verifyAdmin()!==true)throw Error('Verified Jira project administrator required.');check();};
 await verify();
 const locator={projectScope,spaceId,listPages,readPage,check,allowMissing:true};
 const existing=await ledger.inspect(locator);
 if(existing)return existing; // never overwrite or reset an existing ledger
 const observed=await readFloor();
 if(!sequence(observed)||historicalFloor<observed)throw Error('Historical BR floor is below the visible Jira maximum.');
 await verify();
 const prior=await ledger.inspect(locator);if(prior)return prior;
 const state=ledger.blank(projectScope,historicalFloor);
 const created=await createPage({spaceId:String(spaceId),title:ledger.titleFor(projectScope),bodyHtml:ledger.encode(state)});
 await verify();
 if(!numeric(String(created?.id||'')))throw Error('Registry creation not confirmed. Reopen registry inspection before retrying.');
 const saved=await ledger.inspect({...locator,allowMissing:false});
 if(saved.pageId!==String(created.id)||saved.state.highWater<historicalFloor)throw Error('Canonical registry creation could not be verified.');
 return saved;
}
// Initialize only a missing registry from the complete readable project inventory.
// Historical deleted/hidden numbers cannot be inferred from live Jira search.
// Never reconstruct a missing ledger when surviving publication journals prove
// that durable reservations may already exist.
async function initializeMissing({projectScope,spaceId,actor,identity,verifyAdmin,listPages,readPage,createPage,readFloor,readRecovery,check=()=>{},onPhase=async()=>{}}){
 const locator={projectScope,spaceId,listPages,readPage,check,allowMissing:true};
 const verify=async()=>{check();if(verifyIdentity(await identity())!==actor||await verifyAdmin()!==true)throw Error('Automatic BR registry initialization requires a verified Jira project administrator.');check();};
 const existing=await ledger.inspect(locator);
 if(existing)return existing;
 await onPhase('Initialize missing shared BR numbering registry');
 await verify();
 if(typeof readRecovery!=='function')throw Error('BR recovery inventory is unavailable.');
 const inventories=await readRecovery();check();
 if(!Array.isArray(inventories)||!inventories.length||inventories.some(i=>!Array.isArray(i?.rows)||!Array.isArray(i?.errors)||i.errors.length))throw Error('BR recovery inventory is incomplete; registry initialization is unsafe.');
 if(inventories.some(i=>i.rows.some(r=>r.state?.publicationJournal)))throw Error('A publication journal already exists but its numbering registry is missing. Recover the original registry instead of creating a new one.');
 const floor=await readFloor();
 if(!sequence(floor))throw Error('Invalid Jira BR number floor.');
 await verify();
 const prior=await ledger.inspect(locator);if(prior)return prior;
 const state=ledger.blank(projectScope,floor);
 let created;
 try{created=await createPage({spaceId:String(spaceId),title:ledger.titleFor(projectScope),bodyHtml:ledger.encode(state)});}
 catch(error){
  // Another client may have created the same canonical title, or the
  // create response may have been lost. Re-read; never blindly create again.
  await verify();const recovered=await ledger.inspect(locator);
  if(recovered&&recovered.state.highWater>=floor)return recovered;
  throw Error('Automatic BR registry creation could not be verified: '+String(error.message||error));
 }
 await verify();
 const saved=await ledger.inspect({...locator,allowMissing:false});
 if(!numeric(String(created?.id||''))||saved.pageId!==String(created.id)||saved.state.highWater<floor)throw Error('Automatic canonical registry creation could not be verified.');
 return saved;
}
async function reserveIndependent({store,pageId,revision,expectedActor,projectScope,spaceId,listPages,readPage,updatePage,identity,readFloor,projectId,projectKey,check=()=>{}}){
 const verify=async()=>{check();if(verifyIdentity(await identity())!==expectedActor)throw Error('Verified BA account changed.');check();};
 await verify();const row=await store.read(pageId);
 const s=row.state,intent=require('./ba-independent-publication-intent').validate(s,s.publicationIntent);
 if(row.revision!==revision||s.ownerId!==expectedActor||s.transfer||s.archivedAt||s.publicationJournal||intent.projectId!==projectId||intent.projectKey!==projectKey)throw Error('BR ownership, revision or publication target changed.');
 const time=Date.parse(intent.checkedAt);
 if(time>Date.now()+5000||Date.now()-time>300000)throw Error('Refresh the live Jira preflight before reserving numbers.');
 const roots=intent.items.filter(i=>i.kind==='Epic').map(i=>i.path);
 const record=await ledger.inspect({projectScope,spaceId,listPages,readPage,check});
 const floor=await readFloor();
 if(!sequence(floor))throw Error('Invalid live BR number floor.');
 await verify();
 const latest=await store.read(pageId);
 if(latest.revision!==revision||latest.state.ownerId!==expectedActor)throw Error('BR changed before reserving numbers.');
 const assignments=await ledger.reserve({projectScope,spaceId,pageId:record.pageId,readPage,updatePage,identity,actor:expectedActor,roots,verifiedFloor:floor});
 await verify();
 const saved=await ledger.inspect({projectScope,spaceId,listPages,readPage,check});
 if(saved.pageId!==record.pageId||JSON.stringify(ledger.assignmentsFor(saved.state,roots))!==JSON.stringify(assignments))throw Error('Canonical BR number reservation could not be verified.');
 const after=await store.read(pageId);
 if(after.revision!==revision||after.state.ownerId!==expectedActor)throw Error('BR changed during reservation. Reserved identities are retained; reopen the current BR.');
 return assignments;
}
module.exports={visibleFloor,provision,initializeMissing,reserveIndependent};
