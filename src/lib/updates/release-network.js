'use strict';
// Shared HTTPS release transport. A configured proxy is never bypassed on failure.
const http=require('node:http');
const https=require('node:https');
const tls=require('node:tls');
const {URL}=require('node:url');

function vscodeProxy(){
 try{
  const config=require('vscode').workspace.getConfiguration('http');
  return {proxy:String(config.get('proxy')||'').trim(),support:config.get('proxySupport'),authorization:String(config.get('proxyAuthorization')||'')};
 }catch{return {};}
}
function bypass(host,port,noProxy){
 return String(noProxy||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean).some(rule=>{
  if(rule==='*')return true;
  const m=/^([^:]+)(?::(\d+))?$/.exec(rule);
  if(!m||m[2]&&m[2]!==String(port))return false;
  const domain=m[1].replace(/^\*?\./,'');
  return host===domain||host.endsWith('.'+domain);
 });
}
function proxyFor(url,{env=process.env,settings=vscodeProxy()}={}){
 const host=url.hostname.toLowerCase(),port=url.port||'443';
 if(settings.support==='off'||bypass(host,port,env.no_proxy||env.NO_PROXY))return null;
 const raw=settings.proxy||env.https_proxy||env.HTTPS_PROXY||env.all_proxy||env.ALL_PROXY||env.http_proxy||env.HTTP_PROXY||'';
 if(!raw)return null;let proxy;
 try{proxy=new URL(raw);}catch{throw Error('Invalid GitHub HTTPS proxy configuration. Check VS Code http.proxy.');}
 if(!['http:','https:'].includes(proxy.protocol)||!proxy.hostname||proxy.pathname!=='/'||proxy.search||proxy.hash)throw Error('Unsupported GitHub proxy configuration. Use an approved HTTP or HTTPS proxy URL.');
 let authorization=settings.authorization||'';
 if(!authorization&&(proxy.username||proxy.password)){
  try{authorization='Basic '+Buffer.from(decodeURIComponent(proxy.username)+':'+decodeURIComponent(proxy.password)).toString('base64');}
  catch{throw Error('Invalid GitHub proxy credentials.');}
 }
 if(/[\r\n]/.test(authorization))throw Error('Invalid GitHub proxy authorization.');
 return {protocol:proxy.protocol,hostname:proxy.hostname,port:Number(proxy.port||(proxy.protocol==='https:'?443:80)),authorization};
}
function connectAgent(proxy){
 const agent=new https.Agent({keepAlive:false});
 agent.createConnection=(options,callback)=>{
  const target=options.host||options.hostname,port=Number(options.port||443),authority=target+':'+port;
  let tunnel,finished=false;
  const finish=(error,socket)=>{if(finished){if(socket)socket.destroy();return;}finished=true;callback(error,socket);};
  const headers={Host:authority};
  if(proxy.authorization)headers['Proxy-Authorization']=proxy.authorization;
  const client=proxy.protocol==='https:'?https:http;
  const req=client.request({hostname:proxy.hostname,port:proxy.port,method:'CONNECT',path:authority,headers,agent:false,timeout:15000,rejectUnauthorized:true});
  req.on('connect',(res,socket,head)=>{
   if(res.statusCode!==200){socket.destroy();finish(Error('GitHub proxy CONNECT returned HTTP '+Number(res.statusCode||0)+'.'));return;}
   if(head.length)socket.unshift(head);
   tunnel=tls.connect({socket,servername:target,rejectUnauthorized:true});
   tunnel.setTimeout(15000,()=>tunnel.destroy(Object.assign(Error('GitHub proxy TLS handshake timed out.'),{code:'ETIMEDOUT'})));
   tunnel.once('secureConnect',()=>{tunnel.setTimeout(0);finish(null,tunnel);});
   tunnel.once('error',error=>finish(error));
  });
  req.on('error',error=>{if(tunnel)tunnel.destroy();finish(error);});
  req.on('timeout',()=>req.destroy(Object.assign(Error('GitHub proxy connection timed out.'),{code:'ETIMEDOUT'})));
  req.end();
 };
 return agent;
}
function optionsFor(url){
 const proxy=proxyFor(url);
 return proxy?{agent:connectAgent(proxy)}:{};
}
const retryable=error=>['EAI_AGAIN','ENOTFOUND','ETIMEDOUT','ECONNRESET','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH'].includes(error?.code);
function diagnostic(error){
 const code=String(error?.code||''),message=String(error?.message||error||'Unknown error');
 if(['ENOTFOUND','EAI_AGAIN'].includes(code)||/\b(?:ENOTFOUND|EAI_AGAIN)\b/.test(message))return 'DNS resolution failed for the GitHub API or configured proxy ('+(code||(/EAI_AGAIN/.test(message)?'EAI_AGAIN':'ENOTFOUND'))+'). Check DNS and VS Code http.proxy.';
 if(/proxy CONNECT returned HTTP 407/i.test(message))return 'GitHub proxy authentication required (HTTP 407). Check the approved proxy configuration.';
 if(/\b(?:ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH)\b/.test(code)||/timed out/i.test(message))return 'GitHub network connection unavailable'+(code?' ('+code+')':'')+'. Check network and proxy settings.';
 if(/CERT_|SELF_SIGNED|UNABLE_TO_VERIFY|certificate/i.test(code+' '+message))return 'GitHub TLS certificate verification failed. Check approved enterprise CA configuration; TLS verification remains enabled.';
 return message;
}
function aggregate(kind,results,errors){
 const rejected=results.filter(r=>r.status==='rejected').map(r=>diagnostic(r.reason));
 const unique=[...new Set(rejected)];
 return Error('Cannot check ATGV '+kind+' releases: '+(unique.length===1?unique[0]:errors.join('; ')));
}
async function withRetry(operation,{sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 try{return await operation();}catch(error){
  if(!retryable(error))throw error;
  await sleep(400);
  return operation();
 }
}
module.exports={proxyFor,bypass,optionsFor,diagnostic,aggregate,withRetry,retryable};
