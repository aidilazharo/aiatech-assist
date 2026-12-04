'use strict';
// Host-wide request scheduler: no credentials or prompts in queue state.
// A model lease is held until the actual provider request settles.
class ModelScheduler {
 constructor({cooldownMs=60000,now=()=>Date.now()}={}){
  this.cooldownMs=cooldownMs;this.now=now;this.active=new Set();this.cooldowns=new Map();this.waiters=[];this.timer=null;this.sequence=0;
 }
 cooling(key){return Math.max(0,(this.cooldowns.get(key)||0)-this.now());}
 acquire(candidates,{signal,priority=2}={}){
  if(!Array.isArray(candidates)||!candidates.length)return Promise.reject(Error('No accessible AI models.'));
  if(signal?.aborted)return Promise.reject(signal.reason||Object.assign(Error('AI request stopped.'),{name:'AbortError'}));
  return new Promise((resolve,reject)=>{
   const job={candidates,priority,sequence:++this.sequence,signal,resolve,reject};
   job.abort=()=>{this.waiters=this.waiters.filter(x=>x!==job);signal?.removeEventListener('abort',job.abort);reject(signal.reason||Object.assign(Error('AI request stopped.'),{name:'AbortError'}));this.drain();};
   signal?.addEventListener('abort',job.abort,{once:true});this.waiters.push(job);this.drain();
  });
 }
 drain(){
  clearTimeout(this.timer);this.timer=null;
  this.waiters.sort((a,b)=>a.priority-b.priority||a.sequence-b.sequence);
  for(const job of [...this.waiters]){
   if(job.signal?.aborted){job.abort();continue;}
   const selected=job.candidates.find(c=>!this.active.has(c.key)&&!this.cooling(c.key)&&!this.cooling(c.providerKey));
   if(!selected)continue;
   this.waiters.splice(this.waiters.indexOf(job),1);job.signal?.removeEventListener('abort',job.abort);
   this.active.add(selected.key);let released=false;
   job.resolve({target:selected.target,release:(error)=>{
    if(released)return;released=true;this.active.delete(selected.key);
    const kind=classify(error);
    if(kind){
     const retry=Number(error?.retryAfterSeconds)*1000;
     const duration=Math.max(this.cooldownMs,Number.isFinite(retry)?retry:0);
     const key=kind==='provider'?selected.providerKey:selected.key;
     this.cooldowns.set(key,Math.max(this.cooldowns.get(key)||0,this.now()+duration));
    }
    this.drain();
   }});
  }
  const delays=this.waiters.flatMap(j=>j.candidates.flatMap(c=>[this.cooling(c.key),this.cooling(c.providerKey)])).filter(n=>n>0);
  if(delays.length)this.timer=setTimeout(()=>this.drain(),Math.min(...delays,2147483647));
 }
}
function classify(error){
 if(!error||error.name==='AbortError')return '';
 const message=String(error.message||''),status=Number(error.status||error.statusCode);
 if(status===429||/rate.limit|quota|allowance|usage limit|too many requests|resource exhausted/i.test(message))return 'provider';
 if([408,504].includes(status)||/timeout|timed out|ETIMEDOUT/i.test(message))return 'model';
 return '';
}
const scheduler=new ModelScheduler();
module.exports={ModelScheduler,scheduler,classify};
