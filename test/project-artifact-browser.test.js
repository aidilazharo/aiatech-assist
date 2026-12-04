'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const browser=require('../src/project-artifact-browser');
const artifacts=require('../src/project-artifacts');
test('artifact browser lists only current project, excludes private drafts, and previews text safely',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-artifact-browser-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const base=await artifacts.ensure(root);
 await fs.writeFile(path.join(base,'generated','mockup.html'),'<script>untrusted()</script>');
 await fs.writeFile(path.join(base,'private','draft.json'),'private');
 await fs.writeFile(path.join(base,'references','secrets.json'),'secret');
 await fs.mkdir(path.join(base,'content','old-snapshot'));
 await fs.writeFile(path.join(base,'content','old-snapshot','old.json'),'old');
 const result=await browser.list(root);
 assert.deepEqual(result.rows.map(x=>x.path),['generated/mockup.html']);
 const value=await browser.preview(root,'generated/mockup.html');
 assert.equal(value.kind,'text');assert.match(value.text,/<script>/);
 for(const file of ['private/draft.json','references/secrets.json','generated/../private/draft.json','content/old-snapshot/old.json']){
  await assert.rejects(browser.resolve(root,file));
 }
});
test('artifact browser rejects symbolic links and oversized image previews',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-artifact-browser-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const base=await artifacts.ensure(root);
 const file=path.join(root,'outside.txt');await fs.writeFile(file,'not an artifact');
 if(process.platform!=='win32'){
  await fs.symlink(file,path.join(base,'references','link.txt'));
  await assert.rejects(browser.resolve(root,'references/link.txt'));
 }
 await fs.writeFile(path.join(base,'references','large.png'),Buffer.alloc(6*1024*1024));
 assert.equal((await browser.preview(root,'references/large.png')).kind,'file');
});

test('thumbnails are read-only raster image previews and reject other file types',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'atgv-artifact-thumbnail-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const base=await artifacts.ensure(root),png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPZkAAAAASUVORK5CYII=','base64');
 await fs.writeFile(path.join(base,'references','image.png'),png);await fs.writeFile(path.join(base,'references','doc.txt'),'text');
 const value=await browser.thumbnail(root,'references/image.png');assert.equal(value.kind,'image');assert.equal(value.data,'data:image/png;base64,'+png.toString('base64'));
 await assert.rejects(browser.thumbnail(root,'references/doc.txt'),/raster images/);await assert.rejects(browser.thumbnail(root,'references/../image.png'));
});
test('artifact UI previews in a modal and has no open-file route',()=>{
 const read=f=>require('node:fs').readFileSync(path.join(__dirname,'..',f),'utf8');
 const ui=read('media/start.js'),html=read('src/lib/webview/dashboard-html.js');
 assert.match(html,/<dialog id="projectArtifactPreview"/);assert.match(ui,/dialog\.showModal\(\)/);assert.match(ui,/projectArtifactThumbnailResult/);assert.doesNotMatch(ui,/projectArtifactOpen/);
});
