'use strict';
// Project/account scoped repository metadata. No source bodies are persisted.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
function words(value){
 const split=String(value).replace(/([a-z0-9])([A-Z])/g,'$1 $2').toLowerCase();
 return [...new Set(split.match(/[a-z][a-z0-9]{2,63}/g)||[])].slice(0,4096);
}
const term=value=>'w'+digest(value).slice(0,24);
function metadata(name,source){
 const tokens=words(name+' '+source).map(term);
 const imports=[...source.matchAll(/(?:\bfrom\s*|\bimport\s*|\brequire\s*\(\s*|\bimport\s*\(\s*)['"](\.{1,2}\/[A-Za-z0-9_./@+-]{1,180})['"]/g)].map(m=>m[1]);
 return {tokens,imports:[...new Set(imports)].slice(0,128)};
}
async function safeFile(file){
 const st=await fs.lstat(file).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
 if(st&&(!st.isFile()||st.isSymbolicLink()||st.nlink!==1))throw Error('Unsafe repository index file.');
}
async function openIndex(root,identity){
 const rows=new Map();
 let db=null,read,write,remove,search;
 if(root){
  if(typeof identity!=='string'||!identity)throw Error('A project/account scope is required for the repository index.');
  let DatabaseSync;
  try{DatabaseSync=require('node:sqlite').DatabaseSync;}catch(error){if(error.code!=='ERR_UNKNOWN_BUILTIN_MODULE'&&error.code!=='MODULE_NOT_FOUND')throw error;}
  if(DatabaseSync){
   await fs.mkdir(root,{recursive:true,mode:0o700});
   const st=await fs.lstat(root);
   if(!st.isDirectory()||st.isSymbolicLink())throw Error('Unsafe repository index directory.');
   const dir=await fs.realpath(root),file=path.join(dir,digest('source-index-v1\n'+identity)+'.sqlite');
   for(const suffix of ['','-journal','-wal','-shm'])await safeFile(file+suffix);
   db=new DatabaseSync(file);
   try{
    await fs.chmod(file,0o600).catch(()=>{});
    db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS source_meta(path TEXT PRIMARY KEY, digest TEXT NOT NULL, tokens TEXT NOT NULL, imports TEXT NOT NULL); CREATE VIRTUAL TABLE IF NOT EXISTS source_terms USING fts5(path UNINDEXED, terms);');
    read=db.prepare('SELECT digest,tokens,imports FROM source_meta WHERE path=?');
    write=db.prepare('INSERT INTO source_meta VALUES(?,?,?,?) ON CONFLICT(path) DO UPDATE SET digest=excluded.digest,tokens=excluded.tokens,imports=excluded.imports');
    remove=db.prepare('DELETE FROM source_terms WHERE path=?');
    search=db.prepare('SELECT path FROM source_terms WHERE source_terms MATCH ?');
   }catch(error){db.close();throw error;}
  }
 }
 let reused=0,updated=0;
 return {
  persistent:!!db,
  index(name,hash,source){
   const old=read?.get(name);let info;
   if(old?.digest===hash)try{
    const tokens=JSON.parse(old.tokens),imports=JSON.parse(old.imports);
    if(Array.isArray(tokens)&&tokens.length<=4096&&tokens.every(x=>typeof x==='string'&&/^w[0-9a-f]{24}$/.test(x))&&Array.isArray(imports)&&imports.length<=128&&imports.every(x=>typeof x==='string'&&/^\.{1,2}\/[A-Za-z0-9_./@+-]{1,180}$/.test(x)))info={tokens,imports};
   }catch{}
   if(info)reused++;
   else{
    info=metadata(name,source);updated++;
    if(db){
     db.exec('BEGIN IMMEDIATE');
     try{write.run(name,hash,JSON.stringify(info.tokens),JSON.stringify(info.imports));remove.run(name);db.prepare('INSERT INTO source_terms(path,terms) VALUES(?,?)').run(name,info.tokens.join(' '));db.exec('COMMIT');}
     catch(error){db.exec('ROLLBACK');throw error;}
    }
   }
   rows.set(name,info);return info;
  },
  rank(terms,required,baseScore){
   const query=[...new Set(terms.map(term))].slice(0,80),wanted=new Set(query);
   const hits=db&&query.length?new Set(search.all(query.join(' OR ')).map(x=>x.path)):null;
   const ranks=new Map([...rows].map(([name,info])=>[name,baseScore(name)+(hits&&!hits.has(name)?0:info.tokens.filter(x=>wanted.has(x)).length*14)]));
   const sort=(a,b)=>ranks.get(b)-ranks.get(a)||a.localeCompare(b);
   const seeds=[...rows.keys()].sort(sort).slice(0,12),edges=new Map();
   for(const [name,info] of rows){
    const deps=new Set();
    for(const spec of info.imports){
     const target=path.posix.normalize(path.posix.join(path.posix.dirname(name),spec));
     if(target.startsWith('../')||path.posix.isAbsolute(target))continue;
     for(const candidate of [target,...['.ts','.tsx','.js','.jsx','.mjs','.cjs','.vue','.json','/index.ts','/index.tsx','/index.js'].map(x=>target+x)])if(rows.has(candidate)){deps.add(candidate);break;}
    }
    edges.set(name,deps);
   }
   const seedSet=new Set([...required,...seeds]);
   for(const [name,deps] of edges){
    if(seedSet.has(name))for(const dep of deps)ranks.set(dep,ranks.get(dep)+25);
    if([...deps].some(dep=>seedSet.has(dep)))ranks.set(name,ranks.get(name)+15);
   }
   return [...rows.keys()].sort(sort);
  },
  prune(){
   if(!db)return;
   const del=db.prepare('DELETE FROM source_meta WHERE path=?');
   db.exec('BEGIN IMMEDIATE');
   try{for(const row of db.prepare('SELECT path FROM source_meta').all())if(!rows.has(row.path)){del.run(row.path);remove.run(row.path);}db.exec('COMMIT');}
   catch(error){db.exec('ROLLBACK');throw error;}
  },
  stats:()=>({reused,updated,persistent:!!db}),
  close(){db?.close();}
 };
}
module.exports={openIndex,words,metadata};
