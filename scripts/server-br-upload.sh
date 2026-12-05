#!/usr/bin/env bash
set -euo pipefail
BASE="${ATGV_SERVER_BASE:?Run via run.sh}"
REPO="${ATGV_SERVER_REPO:?}"
REV="${ATGV_SERVER_REVISION:?}"
input="$BASE/business-requirements"
[[ ! -L "$input" ]] || { echo 'Unsafe BR directory symlink.'; exit 2; }
mkdir -p "$input"
work=$(mktemp -d /tmp/atgv-br.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
git -C "$REPO" archive "$REV" -- src | tar -x -C "$work"
timeout --kill-after=10s "${ATGV_BR_TIMEOUT:-600}" node - "$work" "$input" <<'JS'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {importDocumentText,splitDocumentText}=require(path.join(process.argv[2],'src/discovery-import'));
(async()=>{
 const root=process.argv[3];let count=0,failed=0;
 for(const e of fs.readdirSync(root,{withFileTypes:true})){
  if(!e.isFile()||!/[.](pdf|docx|xlsx)$/i.test(e.name))continue;
  const file=path.join(root,e.name),size=fs.statSync(file).size;
  const id=crypto.createHash('sha256').update(e.name).digest('hex').slice(0,12);count++;
  try{
   if(size>12*1024*1024)throw Error('FILE_SIZE');
   const doc=await importDocumentText(file),chunks=splitDocumentText(doc.text);
   if(chunks.join('')!==doc.text||doc.truncated)throw Error('INCOMPLETE_EXTRACTION');
   console.log(JSON.stringify({document:id,bytes:size,characters:doc.characters,sections:chunks.length,status:'PASS'}));
  }catch(e){failed++;console.log(JSON.stringify({document:id,bytes:size,status:'FAIL',code:e.message==='FILE_SIZE'?'FILE_SIZE':e.message==='INCOMPLETE_EXTRACTION'?'INCOMPLETE_EXTRACTION':'IMPORT_ERROR'}));}
 }
 console.log(JSON.stringify({documents:count,passed:count-failed,failed,scope:'local production importer and chunking; no AI mapping or Jira publication'}));
 if(!count)process.exitCode=2;else if(failed)process.exitCode=1;
})().catch(()=>{console.error('BR import harness failed.');process.exitCode=1;});
JS
