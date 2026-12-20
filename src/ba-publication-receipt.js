'use strict';
const {encodeJsonBlock,readJsonBlock}=require('./confluence-json-record');
const {validateDraft}=require('./ba-independent-cycle-store');
const {complete}=require('./ba-independent-publisher');
const marker='ATGV-JIRA-PUBLICATION-RECEIPT-V1:',max=150000;
const prefix=projectKey=>'ATGV · Jira publication · '+projectKey+' · ';
async function record({row,actor,connection,read,list,create,verify}){
 const s=row.state;
 // The receipt does not contain source files, discovery answers, or draft text.
 if(!complete(s)||s.ownerId!==actor||s.publicationJournal.schema!==2||s.archivedAt)throw Error('Verified Jira publication is required before recording in Confluence.');
 validateDraft(s);
 const j=s.publicationJournal;
 const receipt={schema:1,cycle:s.id,fingerprint:j.fingerprint,projectId:j.projectId,projectKey:j.projectKey,
  items:j.items.map(i=>({key:i.key,marker:i.marker,parent:i.parent?j.items.find(p=>p.path===i.parent).key:null}))};
 const title=prefix(j.projectKey)+s.id;
 const raw=JSON.stringify(receipt);
 const html='<h1>Verified Jira publication</h1><p>Jira issues: '+receipt.items.map(i=>i.key).join(', ')+'</p>'+encodeJsonBlock(marker,raw,max);
 await verify();
 const {spaceId,destination}=await connection();
 const matches=(await list(spaceId,title)).filter(page=>page.title===title);
 if(matches.length>1)throw Error('Multiple Confluence publication receipts found.');
 await verify();
 const pageId=String((matches[0]||await create({spaceId,title,bodyHtml:html}))?.id||'');
 if(!/^[1-9]\d*$/.test(pageId))throw Error('Confluence did not confirm the receipt page ID.');
 const page=await read(pageId);
 if(String(page?.id)!==pageId||String(page.spaceId)!==spaceId||page.title!==title||page.status!=='current'||
    JSON.stringify(JSON.parse(readJsonBlock(page.body?.storage?.value,marker,max)))!==raw)
  throw Error('Confluence receipt could not be verified. No Jira work was repeated.');
 await verify();
 return {pageId,destination,fingerprint:j.fingerprint};
}
module.exports={record};
