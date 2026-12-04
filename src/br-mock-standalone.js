'use strict';
// Independent loopback-only synthetic API for a failed frontend. No real DB
// or network upstream, no execution of generated handler code.
const http=require('node:http'),fs=require('node:fs'),crypto=require('node:crypto'),mock=require('./br-mock-contract');
let active=null;
async function start(root,{contract,storeFile}){
 if(active)throw Error('A standalone BR mock API is already running.');
 const validated=mock.parse(contract);
 if(!validated.resources.length)throw Error('No BR mock collections available.');
 const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(storeFile);
 try{
  fs.chmodSync(storeFile,0o600);
  db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS mock_records (scope TEXT NOT NULL, route TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(scope,route))');
  const scope=crypto.createHash('sha256').update(JSON.stringify(validated.resources.map(({seed,...r})=>r))).digest('hex');
  const store={read(route){const row=db.prepare('SELECT data FROM mock_records WHERE scope=? AND route=?').get(scope,route);return row?JSON.parse(row.data):undefined;},write(route,rows){db.prepare('INSERT INTO mock_records(scope,route,data) VALUES(?,?,?) ON CONFLICT(scope,route) DO UPDATE SET data=excluded.data').run(scope,route,JSON.stringify(rows));}};
  const api=mock.createApi(validated,store,crypto.randomUUID);
  const state={cwd:root,logs:'Standalone synthetic BR API; real backend not verified.',server:null,url:'',running:false};
  const server=http.createServer(async(req,res)=>{
   const reply=(status,body)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store','x-atgv-mock-preview':'true','x-atgv-mock-data':'true','x-content-type-options':'nosniff'});res.end(status===204?'':JSON.stringify(body));};
   try{
    const expected='127.0.0.1:'+server.address().port;
    if(req.headers.host!==expected||req.headers.origin&&req.headers.origin!=='http://'+expected)return reply(403,{status:403,title:'Local mock only'});
    const url=new URL(req.url,'http://'+expected),method=String(req.method||'GET').toUpperCase();
    if(url.pathname==='/api/v1/health'&&method==='GET')return reply(200,{status:'mock',database:'simulated'});
    let body=null;
    if(!['GET','HEAD'].includes(method)){
     if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return reply(415,{status:415,title:'JSON required'});
     const chunks=[];let size=0;
     for await(const chunk of req){size+=chunk.length;if(size>1048576)return reply(413,{status:413,title:'Input too large'});chunks.push(chunk);}
     try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return reply(400,{status:400,title:'Invalid JSON'});}
    }
    const result=api({method,pathname:url.pathname,query:url.searchParams,body});
    return result?reply(result.status,result.body):reply(501,{status:501,title:'Mock endpoint not implemented'});
   }catch{return reply(503,{status:503,title:'Local mock store unavailable'});}
  });
  state.server=server;server.requestTimeout=15000;server.headersTimeout=10000;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'127.0.0.1',port:0},resolve);});
  state.url='http://127.0.0.1:'+server.address().port+validated.resources[0].path;
  state.running=true;active=state;
  server.on('error',()=>{state.logs+='\nStandalone mock server error.';});
  server.once('close',()=>{state.running=false;if(active===state)active=null;db.close();});
  return {url:state.url,pid:null};
 }catch(error){db.close();throw error;}
}
function logs(){const s=active;return s?{running:s.running,cwd:s.cwd,previewUrl:s.url,apiUrl:s.url,pid:null,mockPreview:true,logs:s.logs}:{running:false,logs:''};}
function running(){return !!active;}
async function stop(){if(!active)return {stopped:false};const s=active;await new Promise(resolve=>{s.server.close(resolve);s.server.closeAllConnections?.();});return {stopped:true,logs:s.logs};}
module.exports={start,stop,logs,running};
