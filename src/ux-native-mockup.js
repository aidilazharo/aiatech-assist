'use strict';
// Read-only browser rendering of the actual local synthetic application.
// Proposed pages are composed in a disposable browser document; never write
// to the source checkout or represent the proposal as implemented software.
const path=require('node:path');
const native=require('./ux-native-preview');
const {resolveBrowser,localUrl}=require('./developer-visual-regression');
const {xml}=require('./ux-design-visual');
const PNG=Buffer.from([137,80,78,71,13,10,26,10]);
const width=1440,height=900;
const prefix='<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900" viewBox="0 0 1440 900"><image width="1440" height="900" href="data:image/png;base64,';
const suffix='"/></svg>';
function validSvg(svg){
 if(typeof svg!=='string'||svg.length>11*1024*1024||!svg.startsWith(prefix)||!svg.endsWith(suffix))return false;
 const data=svg.slice(prefix.length,-suffix.length);
 if(!/^[A-Za-z0-9+/]+={0,2}$/.test(data))return false;
 const bytes=Buffer.from(data,'base64');
 return bytes.length>=24&&bytes.length<=8*1024*1024&&bytes.subarray(0,8).equals(PNG)&&bytes.readUInt32BE(16)===width&&bytes.readUInt32BE(20)===height;
}
function image(png){const svg=prefix+png.toString('base64')+suffix;if(!validSvg(svg))throw Error('Native mockup screenshot is invalid.');return svg;}
function label(v){return typeof v==='string'?v.trim().replace(/[\x00-\x1f]/g,' ').slice(0,100):'';}
function layout(raw){
 if(!raw||typeof raw!=='object')throw Error('New screen requires a concrete mockupLayout. Regenerate using the existing application shell.');
 const array=(v,n)=>Array.isArray(v)?v.slice(0,n):[];
 const fields=array(raw.fields,12).map(f=>({label:label(f?.label),type:['text','number','date','select'].includes(f?.type)?f.type:'text',options:array(f?.options,12).map(label).filter(Boolean)})).filter(f=>f.label);
 const actions=array(raw.actions,6).map(label).filter(Boolean),columns=array(raw.columns,10).map(label).filter(Boolean);
 if(!fields.length&&!columns.length&&!actions.length)throw Error('New screen has no concrete visual controls. Regenerate the design.');
 return {fields,actions,columns,emptyMessage:label(raw.emptyMessage)||'No records yet'};
}
async function compose(page,screen,layoutData,palette){
 // Keep real shell, header, navigation and typography; alter only the main
 // content of the disposable document, never the application repository.
 await page.evaluate(({screen,layoutData,palette})=>{
  const main=document.querySelector('main,[role=main]');
  if(!main)throw Error('Existing application has no identifiable main content region.');
  const existingHeading=main.querySelector('h1'),heading=existingHeading?existingHeading.cloneNode(false):document.createElement('h1');
  heading.removeAttribute('id');heading.textContent=screen.name;
  const node=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const style=(el,props)=>Object.assign(el.style,props);
  const wrap=node('section'),description=node('p',screen.purpose),form=node('div'),notice=node('p','Proposed screen · existing application shell · mock data only');
  style(notice,{color:palette.muted,fontSize:'12px',margin:'0 0 16px'});
  style(description,{color:palette.muted,marginBottom:'24px'});
  style(form,{display:'flex',flexWrap:'wrap',alignItems:'end',gap:'16px',margin:'24px 0'});
  layoutData.fields.forEach(f=>{
   const label=node('label',f.label),input=node(f.type==='select'?'select':'input');
   if(f.type==='select')f.options.forEach(option=>input.append(node('option',option)));else input.type=f.type;
   input.setAttribute('aria-label',f.label);input.disabled=true;
   style(label,{display:'grid',gap:'6px',minWidth:'160px',flex:'1',fontSize:'14px',fontWeight:'500'});
   style(input,{font:'inherit',background:palette.frame,color:palette.ink,border:'1px solid '+palette.line,borderRadius:'8px',padding:'12px',height:'48px'});
   label.append(input);form.append(label);
  });
  layoutData.actions.forEach((action,i)=>{const button=node('button',action);button.disabled=true;style(button,{font:'inherit',height:'48px',padding:'0 20px',borderRadius:'8px',border:'1px solid '+palette.accent,background:i?palette.frame:palette.accent,color:i?palette.accent:palette.buttonInk});form.append(button);});
  wrap.append(notice,heading,description,form);
  if(layoutData.columns.length){
   const table=node('table'),head=node('thead'),row=node('tr'),body=node('tbody'),empty=node('tr'),cell=node('td',layoutData.emptyMessage);
   style(table,{width:'100%',borderCollapse:'collapse'});layoutData.columns.forEach(c=>{const th=node('th',c);style(th,{textAlign:'left',padding:'12px',borderBottom:'1px solid '+palette.line});row.append(th);});
   head.append(row);cell.colSpan=layoutData.columns.length;style(cell,{padding:'24px',color:palette.muted,textAlign:'center',borderBottom:'1px solid '+palette.line});empty.append(cell);body.append(empty);table.append(head,body);wrap.append(table);
  }
  main.replaceChildren(wrap);
 },{screen:{name:screen.name,purpose:screen.purpose},layoutData,palette});
}
async function verifySyntheticServer({root,source,readServer,inside,approvedRepository,check=()=>{},http=fetch}){
 const fallback=require('./project-ux-output').isApprovedPreview(source);
 const app=fallback&&approvedRepository?.root?path.resolve(approvedRepository.root):path.resolve(root,'artifacts','output','application');
 if(fallback){
  if(!approvedRepository||!approvedRepository.root||source.sha!==approvedRepository.sha||source.branch!==approvedRepository.branch||!source.root||path.relative(app,source.root)!=='')throw Error('Native preview requires the verified approved repository identity.');
 }else if(source?.mode!=='output'||path.relative(app,source.root)!=='')throw Error('Existing project design must be prepared in artifacts/output/application. Run SA Prototype first.');
 const state=readServer();check();
 if(!state?.running||state.mockPreview!==true||!inside(app,state.cwd)||(fallback&&state.head!==approvedRepository.sha))throw Error('Run the verified synthetic mock prototype from the selected design source before generating native UI mockups.');
 const origin=localUrl(state.previewUrl).origin;
 const health=await http(origin+'/api/v1/health',{redirect:'manual',signal:AbortSignal.timeout(5000)});
 const status=await health.json().catch(()=>null);
 if(!health.ok||health.headers.get('x-atgv-mock-preview')!=='true'||status?.status!=='mock'||status?.database!=='simulated')throw Error('Native mockup capture requires verified synthetic data; real application records will not be captured.');

 check();return {app,state,origin};
}
async function capture({root,source,design,rawDesign,brId,readServer,inside,approvedRepository,check=()=>{},chromium,http=fetch}){
 const {app,state,origin}=await verifySyntheticServer({root,source,readServer,inside,approvedRepository,check,http});
 const frontendRoots=[...new Set((source.files||[]).map(f=>f.split('/src/')[0]).filter(f=>f&&!f.includes('..')&&!f.startsWith('src/')&& !f.includes('.')))];
 const driver=chromium||resolveBrowser(app,frontendRoots);
 if(!driver)throw Error('Native mockup capture requires installed Playwright in the output application. No generic mockup will be substituted.');
 let browser;
 for(const channel of [undefined,'msedge','chrome']){try{browser=await driver.launch({headless:true,timeout:15000,...(channel?{channel}:{})});break;}catch{}}
 if(!browser)throw Error('Native mockup browser unavailable. Install Playwright Chromium or use an installed Edge/Chrome browser and regenerate.');
 const plan=native.plan(design.screens,source.nativeRoutes||[],brId),out=[];
 const palette=require('./repository-design-style').palette(source);
 palette.buttonInk=require('./repository-design-style').contrast(palette.accent);
 try{
  for(const [i,screen] of design.screens.entries()){
   check();
   const live=readServer();if(!live.running||live.pid!==state.pid||live.mockPreview!==true||!inside(app,live.cwd)||(approvedRepository&&live.head!==approvedRepository.sha))throw Error('Output mock server changed during capture.');
   const match=plan.matches.find(m=>m.screen===screen.name);
   const route=match?.route||'/';
   const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers:'block'});
   try{
    await context.route('**/*',r=>{try{const u=new URL(r.request().url());return u.origin===origin&&['GET','HEAD','OPTIONS'].includes(r.request().method())?r.continue():r.abort();}catch{return r.abort();}});
    const page=await context.newPage();page.setDefaultTimeout(8000);
    const response=await page.goto(origin+route,{waitUntil:'domcontentloaded',timeout:15000});
    if(!response?.ok())throw Error('Output application route is not reachable: '+route);
    await page.locator('main,[role=main]').first().waitFor({state:'visible'});
    await page.evaluate(()=>document.fonts.ready);
    const currentUrl=new URL(page.url());
    if(currentUrl.origin!==origin||currentUrl.pathname.replace(/\/$/,'')!==route.replace(/\/$/,''))throw Error('Native application redirected away from '+route);
    if(match){
     const norm=v=>String(v).toLowerCase().replace(/[^a-z0-9]/g,'');
     const headings=await page.locator('main h1,main h2,[role=main] h1,[role=main] h2').allTextContents();
     const expected=norm(screen.name).replace(/s$/,'');
     if(!headings.some(h=>norm(h).includes(expected))||headings.some(h=>/not found|welcome|sign in/i.test(h)))throw Error('The native route did not render the requested screen: '+screen.name);
    }else{
     const raw=rawDesign?.screens?.find(s=>s.name===screen.name);
     await compose(page,screen,layout(raw?.mockupLayout),palette);
    }
    check();
    const png=await page.screenshot({animations:'disabled',timeout:8000});
    out.push({name:screen.name,index:i+1,svg:image(png),origin:match?'native-screen':'native-shell-proposal',route});
   }finally{await context.close();}
  }
 }finally{await browser.close();}
 return out;
}
module.exports={capture,verifySyntheticServer,validSvg,layout};
