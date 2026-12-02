'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {deleteDocument}=require('../src/ba-independent-delete');
test('Delete discovers all descendants, continues on failure, skips 404 and resumes without deleting other BRs',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-delete-doc-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const map=new Map([['TC-1044',''],['TC-1045','TC-1044'],['TC-1046','TC-1044'],['TC-893',''],['TC-894','TC-893']]);
 const calls=[];let fail=true;
 const opts={registry:{fileFor:()=>path.join(dir,'project.json')},projectId:'demo',pageId:'10',documentId:'doc',actor:'me',journal:{projectKey:'TC',projectId:'1',fingerprint:'doc',items:[{key:'TC-1044'},{key:'TC-9999'}]},config:{get:()=>''},token:'test',
 identity:async()=>({accountId:'me',site:'https://example.atlassian.net',project:'TC'}),
 read:async(c,t,k)=>{if(!map.has(k))throw Error('HTTP 404');return {key:k,fields:{project:{key:'TC'},parent:map.get(k)?{key:map.get(k)}:undefined}};},
 children:async(c,t,k)=>[...map].filter(([,p])=>p===k).map(([key])=>key),
 request:async(url,opts)=>{if(!opts.method)return {id:'1'};const k=url.match(/issue\/(TC-\d+)/)[1];calls.push(k);if(k==='TC-1045'&&fail)throw Error('HTTP 403');assert.ok(![...map.values()].includes(k));map.delete(k);}};
 let result=await deleteDocument(opts);assert.equal(result.verifiedUnavailable,false);assert.ok(calls.includes('TC-1046'));assert.ok(map.has('TC-1044'));assert.ok(!calls.includes('TC-9999'));
 fail=false;result=await deleteDocument(opts);assert.equal(result.verifiedUnavailable,true);assert.deepEqual([...map.keys()],['TC-893','TC-894']);assert.equal(calls.filter(k=>k==='TC-1046').length,1);
});
