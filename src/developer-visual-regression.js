'use strict';
// Compare the rendered shared component, not the surrounding app shell.
// No data mutations, credentials, uploads, or real record screenshots.
const crypto=require('node:crypto'),path=require('node:path');
const {createRequire}=require('node:module');
const shared=require('./developer-approved-ui');
const viewportSizes=Object.freeze([{width:1440,height:900},{width:768,height:1024},{width:390,height:844}]);
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function localUrl(value){
 const url=new URL(value);
 if(!['http:','https:'].includes(url.protocol)||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.username||url.password)throw Error('Visual checks require a verified local application URL.');
 return url;
}
function resolveBrowser(worktree,frontendRoots=[]){
 // Use an already installed Playwright dependency; never install or download
 // a browser as a side effect of development.
 const roots=[worktree,...frontendRoots.map(root=>path.resolve(worktree,root)).filter(root=>root.startsWith(path.resolve(worktree)+path.sep))];const fs=require('node:fs');
 for(const name of ['frontend','client','ReactTS_Frontend','apps/web'])if(fs.existsSync(path.join(worktree,name,'package.json')))roots.push(path.join(worktree,name));
 for(const root of roots){
  const req=createRequire(path.join(root,'package.json'));
  for(const pkg of ['playwright','@playwright/test','playwright-core']){
   let resolved;try{resolved=req.resolve(pkg);}catch{continue;}
   const rel=path.relative(root,resolved);
   if(rel.startsWith('..')||path.isAbsolute(rel)||!rel.split(path.sep).includes('node_modules'))continue;
   try{const chromium=req(pkg).chromium;if(chromium?.launch)return chromium;}catch{}
  }
 }
 return null;
}
function baseline(item){
 const exporter=require('./ux-prototype-export');
 const c=item.derivedVisualContract;
 if(item.frontendSnapshot)return require('./ux-approved-snapshot').verify(item.frontendSnapshot,c,{key:item.sourceTicketKey,storyKey:item.sourceStoryKey||item.sourceTicketKey,revision:item.number}).html;
 return exporter.render({exists:true,status:'approved',key:item.sourceTicketKey,revisionNumber:item.number,repositorySource:{hasDesign:true},prototype:{screens:[{name:c.screen,visualContract:c}]}});
}
async function pixelCompare(page,a,b){
 // Decode both PNGs using the same browser's canvas, compare actual pixels.
 return page.evaluate(async ({a,b})=>{
  async function pixels(base64){
   const image=new Image();image.src='data:image/png;base64,'+base64;await image.decode();
   const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
   const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
   return {width:image.width,height:image.height,data:ctx.getImageData(0,0,image.width,image.height).data};
  }
  const x=await pixels(a),y=await pixels(b);
  if(x.width!==y.width||x.height!==y.height)return {sameSize:false,width:x.width,height:x.height,actualWidth:y.width,actualHeight:y.height,differentPixels:null,totalPixels:null};
  let different=0;for(let i=0;i<x.data.length;i+=4)if(x.data[i]!==y.data[i]||x.data[i+1]!==y.data[i+1]||x.data[i+2]!==y.data[i+2]||x.data[i+3]!==y.data[i+3])different++;
  return {sameSize:true,width:x.width,height:x.height,differentPixels:different,totalPixels:x.width*x.height};
 },{a:a.toString('base64'),b:b.toString('base64')});
}
function styleSnapshot(panel){
 const properties=['font-family','font-size','font-weight','line-height','color','background-color','border-radius','border-width','border-color','padding','margin','display','gap','box-sizing','text-align','letter-spacing'];
 const root=panel.getBoundingClientRect(),out={};
 for(const [name,el] of [['panel',panel],['heading',panel.querySelector('h1')],['label',panel.querySelector('label')],['input',panel.querySelector('input')],['button',panel.querySelector('button')],['empty',panel.querySelector('.empty')]]){
  if(!el)continue;const computed=getComputedStyle(el),r=el.getBoundingClientRect();
  out[name]={rect:[r.x-root.x,r.y-root.y,r.width,r.height].map(v=>Math.round(v*100)/100),style:Object.fromEntries(properties.map(key=>[key,computed.getPropertyValue(key)]))};
 }
 return out;
}
function compareStyles(expected,actual){
 if(!expected||typeof expected!=='object'||!actual||typeof actual!=='object')return [];
 const changes=[];
 for(const [element,ref] of Object.entries(expected)){
  const observed=actual[element];if(!observed){changes.push({element,property:'presence',expected:'present',actual:'missing'});continue;}
  if(JSON.stringify(ref.rect)!==JSON.stringify(observed.rect))changes.push({element,property:'relative bounds',expected:ref.rect,actual:observed.rect});
  for(const [property,value] of Object.entries(ref.style||{}))if(value!==observed.style?.[property])changes.push({element,property,expected:String(value).slice(0,160),actual:String(observed.style?.[property]||'').slice(0,160)});
 }
 return changes.slice(0,50);
}
function guardStyleRepair(files){
 if(!Array.isArray(files)||!files.length)throw Error('Visual repair must include an actual stylesheet change.');
 for(const file of files){
  const name=String(file.path||'').replace(/\\/g,'/');
  if(!/\.(?:css|scss|sass|less)$/i.test(name)||/(?:^|\/)(?:atgv-approved|atgv-design|tests?|__tests__|node_modules|dist|build)(?:\/|$)/i.test(name))throw Error('Visual repair may only modify existing unprotected application stylesheets: '+name);
 }
 return files;
}
async function verify({worktree,url,apiUrl='',handoff,chromium,frontendRoots=[],check=()=>{},onResult=async()=>{}}){
 const items=shared.supported(handoff);
 if(!items.length)return {status:'not-applicable',passed:null,checks:[]};
 const origins=new Set([localUrl(url).origin]);if(apiUrl)origins.add(localUrl(apiUrl).origin);check();
 const driver=chromium||resolveBrowser(worktree,frontendRoots);
 if(!driver)return {status:'unavailable',passed:null,reason:'Playwright is not installed in a verified project package.',checks:[]};
 let browser;try{browser=await driver.launch({headless:true,timeout:15000});}
 catch{return {status:'unavailable',passed:null,reason:'Installed Playwright Chromium could not start. Verify the local browser installation.',checks:[]};}
 const checks=[];
 try{
  for(const item of items){
   const contract=item.derivedVisualContract;
   require('./ux-screen-contract').validate(contract,{name:item.screens?.[0]?.name});
   for(const viewport of viewportSizes){
    check();const context=await browser.newContext({viewport,deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers:'block'});
    let referencePng;
    let result={ticket:item.sourceTicketKey,revision:item.number,contractSha:contract.sha,viewport,status:'unavailable'};
    try{
     // Only local requests in the disposable context. Never use the user's
     // browser profile, storage or credentials.
     await context.route('**/*',route=>{try{const u=localUrl(route.request().url());return origins.has(u.origin)&&['GET','HEAD','OPTIONS'].includes(route.request().method())?route.continue():route.abort();}catch{return route.abort();}});
     const actual=await context.newPage(),reference=await context.newPage();
     actual.setDefaultTimeout(5000);reference.setDefaultTimeout(5000);
     await actual.goto(url,{waitUntil:'domcontentloaded',timeout:12000});check();
     const target=actual.locator('[data-contract-sha="'+contract.sha+'"] .atgv-approved-crud');
     await target.waitFor({state:'visible',timeout:5000});
     await actual.waitForFunction(sha=>{const p=document.querySelector('[data-contract-sha="'+sha+'"] .atgv-approved-crud');return p&&p.getAttribute('aria-busy')==='false';},contract.sha,{timeout:8000});
     const safe=await target.evaluate((el,empty)=>!el.querySelector('.item')&&!!el.querySelector('.empty')&&el.querySelector('.empty').textContent===empty&&Array.from(el.querySelectorAll('input,textarea')).every(x=>!x.value),contract.empty);
     if(!safe){result.reason='Empty-state comparison requires a fresh synthetic or empty local dataset; no live records were captured.';}
     else{
      const bounds=await target.boundingBox();if(!bounds||bounds.width<1||bounds.width>viewport.width+1||bounds.height>viewport.height*2)throw Error('Approved component has invalid or overflowing bounds.');
      await reference.setContent(baseline(item),{waitUntil:'domcontentloaded',timeout:8000});
      // Match the actual component width without changing the live page.
      await reference.addStyleTag({content:'main{box-sizing:border-box;width:'+bounds.width+'px;max-width:none;padding:0;margin:0}body{margin:0}'});
      const expected=reference.locator('.atgv-approved-crud');
      await reference.waitForFunction(()=>document.querySelector('.atgv-approved-crud')?.getAttribute('aria-busy')==='false');
      await Promise.all([actual.evaluate(()=>document.fonts.ready),reference.evaluate(()=>document.fonts.ready)]);
      const a=await expected.screenshot({animations:'disabled',timeout:5000}),b=await target.screenshot({animations:'disabled',timeout:5000});
      const comparator=await context.newPage();
      const pixels=await pixelCompare(comparator,a,b);
      const passed=pixels.sameSize&&pixels.differentPixels===0;
      result={...result,status:passed?'passed':'mismatch',baselineSha:digest(a),actualSha:digest(b),pixels};
      referencePng=a;
      if(!passed){try{result.styleDifferences=compareStyles(await expected.evaluate(styleSnapshot),await target.evaluate(styleSnapshot));}catch{result.styleDifferences=[];}}
     }
    }catch(e){result.reason='Component could not be compared at this viewport. Verify the route, empty state and browser readiness.';if(/invalid or overflowing bounds/.test(String(e.message)))result.status='mismatch';}
    finally{await context.close();}
    checks.push(result);await onResult(result,referencePng);check();
   }
  }
 }finally{await browser.close();}
 const status=checks.some(x=>x.status==='mismatch')?'mismatch':checks.every(x=>x.status==='passed')?'passed':'unavailable';
 return {status,passed:status==='passed'?true:status==='mismatch'?false:null,checks,reason:status==='unavailable'?'One or more component comparisons could not be completed.':''};
}
function requirePassed(result,required){
 if(!required||Array.isArray(required)&&!required.length)return true;
 const checks=result?.checks;
 const expected=Array.isArray(required)?required.flatMap(item=>viewportSizes.map(v=>item.sourceTicketKey+'|'+item.number+'|'+item.derivedVisualContract.sha+'|'+v.width+'x'+v.height)):null;
 const actual=Array.isArray(checks)?checks.map(row=>row.ticket+'|'+row.revision+'|'+row.contractSha+'|'+row.viewport?.width+'x'+row.viewport?.height):[];
 const complete=expected?expected.length===actual.length&&new Set(actual).size===actual.length&&expected.every(key=>actual.includes(key)):actual.length>0;
 if(result?.status==='passed'&&result.passed===true&&complete&&checks.every(row=>row.status==='passed'))return true;
 const mismatch=result?.status==='mismatch';
 const error=Error(mismatch?'Approved UI visual comparison failed. Correct the rendered component differences before completing development.':'Mandatory visual verification is unavailable. '+(result?.reason||'No verified comparison evidence.')+' Install a compatible Playwright/Chromium in the verified frontend package, open the approved route with an empty or synthetic dataset, then rerun verification.');
 error.code=mismatch?'UI_VISUAL_MISMATCH':'UI_VISUAL_UNAVAILABLE';
 throw error;
}
module.exports={viewportSizes,localUrl,resolveBrowser,baseline,pixelCompare,verify,requirePassed,compareStyles,guardStyleRepair};
