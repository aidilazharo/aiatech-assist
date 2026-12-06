'use strict';
// Conservative literal route discovery. This is source evidence, not a browser test.
const clean=s=>String(s||'').replace(/\/\*[\s\S]*?\*\/|(?:^|\s)\/\/[^\r\n]*/gm,' ');
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]/g,'');
function discover(files){
 const out=[];
 for(const file of files||[]){
  if(!/(?:^|\/)(?:routes?|router|App|main|index)(?:[./_-]|$)/i.test(file.path))continue;
  const code=clean(file.content);
  const pattern=/\bpath\s*[:=]\s*(?:\{\s*)?(['"])(\/?[a-zA-Z0-9][a-zA-Z0-9/_-]*)\1/g;
  const found=[...code.matchAll(pattern)];
  found.forEach((m,i)=>{
   const tail=code.slice(m.index+m[0].length,Math.min(found[i+1]?.index??code.length,m.index+1800));
   const binding=tail.match(/\b(?:element|Component|component|lazy|loadComponent)\s*[:=]/);
   if(!binding)return;
   const excerpt=tail.slice(binding.index,binding.index+1000);
   const names=[...new Set([...excerpt.matchAll(/\b([A-Z][a-zA-Z0-9]*(?:Page|Screen|View|Form))\b/g)].map(x=>x[1]))];
   if(!names.length)return;
   const route='/'+m[2].replace(/^\/+/,'');
   if(!out.some(x=>x.route===route&&x.file===file.path))out.push({route,file:file.path,components:names});
  });
 }
 return out.slice(0,500);
}
function plan(screens,routes,brId){
 const matches=[],missing=[];
 const br=/^BR-\d+$/i.test(brId||'')?'/'+brId.toLowerCase():'';
 for(const screen of screens){
  const name=norm(screen.name),singular=name.replace(/s$/,'');
  if(!name||name.length<3){missing.push(String(screen.name||'Unnamed screen'));continue;}
  const score=r=>{
   const leaf=norm(r.route.split('/').pop());
   const component=r.components.map(c=>norm(c.replace(/(?:Page|Screen|View|Form)$/,'')));
   if(component.includes(name)||leaf===name)return 4;
   if(component.some(c=>c===singular||c.startsWith(singular)&&singular.length>=6))return 2;
   return 0;
  };
  const candidates=routes.map(r=>({r,score:score(r)})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||(b.r.route===br)-(a.r.route===br));
  if(!candidates.length||(candidates.length>1&&candidates[0].score===candidates[1].score&&candidates[0].r.route!==br)){missing.push(screen.name);continue;}
  matches.push({screen:screen.name,route:candidates[0].r.route,file:candidates[0].r.file});
 }
 return {matches,missing};
}
function url(base,route){
 const u=new URL(base);
 if(!['http:','https:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.username||u.password||!/^\/[a-zA-Z0-9][a-zA-Z0-9/_-]*$/.test(route))throw Error('Unsafe native preview URL.');
 u.pathname=route;u.search='';u.hash='';return u.toString();
}
module.exports={discover,plan,url};
