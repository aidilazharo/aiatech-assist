'use strict';
// Private local BA state; remote Jira writes still require verified live identity,
// permissions, explicit approval and a durable write journal.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const memory=require('./workspace-memory');
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function open(root){
 const loc=memory.projectLocation(root);
 if(!loc)return null; // Preserve read/write compatibility for legacy unmanaged workspaces.
 const file=path.join(memory.memoryDirectory(loc.workspace),'ba-'+loc.projectId+'.sqlite');
 for(const name of [file,file+'-wal',file+'-shm']){
  const st=fs.lstatSync(name,{throwIfNoEntry:false});
  if(st&&(!st.isFile()||st.isSymbolicLink()||st.nlink!==1))throw Error('Unsafe BA SQLite storage.');
 }
 const Database=memory.databaseSync(),db=new Database(file);
 try{
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=8000; PRAGMA foreign_keys=ON;
   CREATE TABLE IF NOT EXISTS ba_local_pages(scope TEXT NOT NULL,id TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(scope,id));
   CREATE TABLE IF NOT EXISTS ba_local_attachments(scope TEXT NOT NULL,id TEXT NOT NULL,title TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(scope,id,title),FOREIGN KEY(scope,id) REFERENCES ba_local_pages(scope,id));
   CREATE TABLE IF NOT EXISTS ba_checkpoints(scope TEXT NOT NULL, name TEXT NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(scope,name));
   CREATE TABLE IF NOT EXISTS ba_sources(scope TEXT NOT NULL, digest TEXT NOT NULL, name TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(scope,digest));
   CREATE TABLE IF NOT EXISTS ba_cycles(scope TEXT NOT NULL, binding TEXT NOT NULL, revision TEXT NOT NULL, state TEXT NOT NULL, plan TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(scope,binding));
   CREATE TABLE IF NOT EXISTS ba_publication_queue(scope TEXT NOT NULL,binding TEXT NOT NULL,local_id TEXT NOT NULL,node_path TEXT NOT NULL,parent_local_id TEXT,position INTEGER NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL,jira_key TEXT,observed_key TEXT,attempt_id TEXT,PRIMARY KEY(scope,binding,local_id),UNIQUE(scope,binding,node_path),FOREIGN KEY(scope,binding) REFERENCES ba_cycles(scope,binding));`);
  try{fs.chmodSync(file,0o600);}catch{}
  return db;
 }catch(e){db.close();throw e;}
}
function scoped(root,scope,fn){
 const db=open(root);if(!db)return null;
 try{return fn(db,hash(scope));}finally{db.close();}
}
function get(root,scope,name){
 return scoped(root,scope,(db,key)=>{
  const row=db.prepare('SELECT payload FROM ba_checkpoints WHERE scope=? AND name=?').get(key,name);
  return row?JSON.parse(row.payload):null;
 });
}
function put(root,scope,name,value){
 return scoped(root,scope,(db,key)=>{
  db.prepare('INSERT INTO ba_checkpoints VALUES(?,?,?,?) ON CONFLICT(scope,name) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at').run(key,name,JSON.stringify(value),new Date().toISOString());
  return true;
 });
}
// Run a read/modify/write under one SQLite lock across extension windows.
function updateCheckpoint(root,scope,name,change){
 return scoped(root,scope,(db,key)=>{
  db.exec('BEGIN IMMEDIATE');
  try{
   const prior=db.prepare('SELECT payload FROM ba_checkpoints WHERE scope=? AND name=?').get(key,name);
   const next=change(prior?JSON.parse(prior.payload):null);
   if(next==null)db.prepare('DELETE FROM ba_checkpoints WHERE scope=? AND name=?').run(key,name);
   else db.prepare('INSERT INTO ba_checkpoints VALUES(?,?,?,?) ON CONFLICT(scope,name) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at').run(key,name,JSON.stringify(next),new Date().toISOString());
   db.exec('COMMIT');return next;
  }catch(error){db.exec('ROLLBACK');throw error;}
 });
}
function saveSource(root,scope,digest,name,bytes){
 if(crypto.createHash('sha256').update(bytes).digest('hex')!==digest)throw Error('Source SQLite checksum mismatch.');
 return scoped(root,scope,(db,key)=>{
  db.prepare('INSERT OR IGNORE INTO ba_sources VALUES(?,?,?,?)').run(key,digest,name,bytes);return true;
 });
}
function source(root,scope,digest){
 return scoped(root,scope,(db,key)=>{
  const row=db.prepare('SELECT bytes FROM ba_sources WHERE scope=? AND digest=?').get(key,digest);
  if(!row)return null;
  const bytes=Buffer.from(row.bytes);
  if(crypto.createHash('sha256').update(bytes).digest('hex')!==digest)throw Error('Stored BA source checksum mismatch.');
  return bytes;
 });
}
// Stable RFC-compatible UUID derived from permanent cycle marker (not Jira ID).
function uuid(marker){
 const h=hash(marker).slice(0,32).split('');h[12]='5';h[16]=((parseInt(h[16],16)&3)|8).toString(16);
 const x=h.join('');return x.slice(0,8)+'-'+x.slice(8,12)+'-'+x.slice(12,16)+'-'+x.slice(16,20)+'-'+x.slice(20);
}
function savePlan(root,scope,row,plan){
 if(!plan?.binding||!Array.isArray(plan.items))throw Error('Invalid local Jira plan.');
 const journal=row.state.publicationJournal;
 const remote=new Map((journal?.items||[]).map(item=>[item.path,item]));
 const ids=new Map(plan.items.map(item=>[item.path,uuid(item.marker)]));
 if(ids.size!==plan.items.length||new Set(ids.values()).size!==ids.size)throw Error('Duplicate local BR work item.');
 for(const item of plan.items)if(item.parent&&!ids.has(item.parent))throw Error('Missing local Jira parent.');
 return scoped(root,scope,(db,key)=>{
  db.exec('BEGIN IMMEDIATE');
  try{
   db.prepare('INSERT INTO ba_cycles VALUES(?,?,?,?,?,?) ON CONFLICT(scope,binding) DO UPDATE SET revision=excluded.revision,state=excluded.state,plan=excluded.plan,updated_at=excluded.updated_at').run(key,plan.binding,String(row.revision),JSON.stringify(row.state),JSON.stringify(plan),new Date().toISOString());
   const put=db.prepare(`INSERT INTO ba_publication_queue VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(scope,binding,local_id) DO UPDATE SET payload=excluded.payload,status=excluded.status,jira_key=excluded.jira_key,observed_key=excluded.observed_key,attempt_id=excluded.attempt_id`);
   for(const [i,item] of plan.items.entries()){
    const j=remote.get(item.path);
    put.run(key,plan.binding,ids.get(item.path),item.path,item.parent?ids.get(item.parent):null,i,item.kind,JSON.stringify(item),j?.status||'pending',j?.key||null,j?.observedKey||null,j?.attemptId||null);
   }
   db.exec('COMMIT');return true;
  }catch(error){db.exec('ROLLBACK');throw error;}
 });
}
function queue(root,scope,binding){
 return scoped(root,scope,(db,key)=>db.prepare('SELECT local_id,node_path,parent_local_id,kind,status,jira_key,observed_key,attempt_id FROM ba_publication_queue WHERE scope=? AND binding=? ORDER BY position').all(key,binding));
}
function localPages(root,scope){
 const run=fn=>{
  // A managed SQLite store is a hard prerequisite; never fall back to an
  // in-memory journal or to Confluence for a local draft.
  const value=scoped(root,scope,fn);
  if(value===null)throw Error('Managed SQLite BR storage is unavailable.');
  return value;
 };
 return {
  create:(id,title,body)=>run((db,key)=>db.prepare('INSERT INTO ba_local_pages VALUES(?,?,?,?,1)').run(key,id,title,body)),
  read:id=>run((db,key)=>{
   const row=db.prepare('SELECT title,body,revision FROM ba_local_pages WHERE scope=? AND id=?').get(key,id);
   if(!row)throw Error('Local BR not found for this Jira account and project.');
   return {id,title:row.title,spaceId:'0',status:'current',body:{storage:{value:row.body}},version:{number:row.revision}};
  }),
  list:()=>run((db,key)=>db.prepare('SELECT id,title FROM ba_local_pages WHERE scope=?').all(key)),
  update:(id,title,body,revision,{emptyOnly=false}={})=>run((db,key)=>{
   // Recheck attachment evidence atomically with the page revision update.
   const whereEmpty=emptyOnly?' AND NOT EXISTS (SELECT 1 FROM ba_local_attachments WHERE scope=ba_local_pages.scope AND id=ba_local_pages.id)':'';
   if(db.prepare('UPDATE ba_local_pages SET title=?,body=?,revision=revision+1 WHERE scope=? AND id=? AND title=? AND revision=?'+whereEmpty).run(title,body,key,id,title,revision).changes!==1)
    throw Error('Local BR version conflict. Reopen the latest saved draft.');
  }),
  attachments:id=>run((db,key)=>db.prepare('SELECT title,digest FROM ba_local_attachments WHERE scope=? AND id=?').all(key,id)),
  attach:(id,title,digest)=>run((db,key)=>db.prepare('INSERT OR IGNORE INTO ba_local_attachments VALUES(?,?,?,?)').run(key,id,title,digest))
 };
}
module.exports={get,put,updateCheckpoint,saveSource,source,savePlan,queue,uuid,localPages};
