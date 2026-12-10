'use strict';
// Restore only the saved synthetic repository process, never checkout, pull,
// reset, approve a new revision, or terminate another application's process.
async function ensureRepository({project,gate,driver,custom,inside,verify,check=()=>{},onProgress=async()=>{}}){
 const prep=project?.techStackPrepared;
 if(project?.techStackId!=='custom'||!prep||(!gate.repositoryVerified(project)&&!gate.developerAllowed(project)))throw Error('A verified saved Custom Stack is required.');
 check();
 const repo=await driver.repository(prep.root);check();
 if(!repo.clean||!gate.sameSavedRevision(project,repo))throw Error('Saved repository revision changed or contains edits; source preserved. Ask the Solution Architect to review it.');
 const owned=entry=>entry?.running===true&&entry.mockPreview===true&&entry.head===prep.sha&&inside(prep.root,entry.cwd);
 const source=driver.architectSourceLogs();
 if(source.running){
  if(!owned(source))throw Error('A different repository server is running; it was not stopped.');
  await verify(source);check();return source;
 }
 if(driver.localLogs().running)throw Error('Another managed application is running; it was not stopped.');
 const scan=await custom.scan(prep.root);check();
 if(scan.sha!==prep.sha||scan.branch!==prep.branch||scan.clean!==true)throw Error('Saved repository changed during UI/UX startup.');
 const candidates=scan.targets.filter(t=>t.runnable&&t.mockable&&t.role==='frontend');
 const saved=project.techStackCustomPreview?.relative;
 const selected=saved!==undefined?candidates.find(t=>t.relative===saved):candidates.length===1?candidates[0]:null;
 if(!selected)throw Error('Saved synthetic frontend target is missing or ambiguous. Review the Solution Architect stack.');
 await onProgress('Restarting saved repository frontend and synthetic API for UI/UX; existing dependencies reused when valid.');
 check();
 if(driver.localLogs().running||driver.architectSourceLogs().running)throw Error('Another application started during UI/UX recovery; no process was stopped.');
 let pid;
 try{
  await custom.run(prep.root,{sha:prep.sha,relative:selected.relative,previewUrl:prep.previewUrl||selected.previewUrl,mock:true,mockDatabase:true,onProgress});
  const live=driver.localLogs();if(owned(live))pid=live.pid;
  check();
  if(!owned(live))throw Error('Restarted repository process does not match the saved synthetic revision.');
  await verify(live);check();
  const latest=driver.localLogs();
  if(!owned(latest)||latest.pid!==pid)throw Error('Repository process changed during UI/UX recovery.');
  return driver.retainArchitectSource(prep.root);
 }catch(error){
  const latest=driver.localLogs();
  if(pid&&owned(latest)&&latest.pid===pid)await driver.stopLocal().catch(()=>{});
  throw error;
 }
}
module.exports={ensureRepository};
