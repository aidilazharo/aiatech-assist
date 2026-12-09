'use strict';
// Runtime availability and TDD success are separate from completed draft stages.
function current(row,scope){
 return !!(row&&scope.revision&&scope.approvalSha&&row.projectId===scope.projectId&&row.brId===scope.brId&&row.revision===scope.revision&&row.approvalSha===scope.approvalSha);
}
function nextStage({scope,saved,record}){
 if(current(record,scope)&&record.checkpoint&&(record.preflightCheckpoint||record.setupComplete||record.status==='complete'||record.status==='needs-attention'||record.status==='failed'))return 'full';
 if(current(saved,scope)&&saved.initial===true&&saved.checkpoint&&saved.status==='untested-preview'&&!saved.partialPreview)return saved.preDevelopment===true?'initial':'full';
 return 'pre';
}
const DRAFT_GUIDE='ATGV DRAFT TRACEABILITY (Pre-development and Initial Development only): keep normal feature labels (e.g. Products). On each ATGV-created navigation entry show a separate small red BR number adjacent to the feature label, and immediately below the main screen heading show the BR number and exact BR title in small red text. Do not add an extra generic menu. For React render each marker as a separate span with a literal data-atgv-br-preview="BR-NNN" attribute containing the exact selected BR ID and style={{color:"#dc2626",fontSize:"0.75rem"}}. For HTML use the same data attribute and inline color/font-size. Use only plain text inside these spans. Replace the old visible "Local pre-development draft" subtitle with the BR number and title. Do not place BR annotations in form fields, test assertions, or accessible names for functional controls. Preserve existing routes, feature title, access controls and app design.';
const FULL_GUIDE='FULL DEVELOPMENT PRESENTATION: remove ATGV draft-only visible BR number/title badges, BR subtitles, "Local pre-development draft" and ATGV-only navigation annotations from the selected BR feature. Preserve the business-facing feature labels, normal headings, real navigation, permissions, business content and route compatibility. Retain BR traceability as code comments or non-rendered metadata only. Never remove genuine business data or change tests to make this pass. Do not add new visible BR annotations in any code or repair manifest.';
function hideDraftMarkers(text,brId){
 if(!/^BR-\d{1,6}$/.test(brId))throw Error('Invalid BR marker identity.');
 // Only exact, simple draft spans carrying the selected BR ID. No broad
 // source-code substitution, no change to normal labels or unrelated BRs.
 const tagged=new RegExp('<span\\b(?=[^>]{0,400}data-atgv-br-preview\\s*=\\s*["\\\']'+brId+'["\\\'])[^>]{0,400}>[^<{}]{0,500}<\\/span>','g');
 return String(text).replace(tagged,()=>'<span hidden aria-hidden="true" data-atgv-br-reference="'+brId+'" />');
}
function visibleDraftMarkers(text,brId){
 if(!/^BR-\d{1,6}$/.test(brId))return false;
 const marker=new RegExp('data-atgv-br-preview\\s*=\\s*["\\\']'+brId+'["\\\']');
 const legacy=new RegExp(brId+'\\s*[·—:-]\\s*Local pre-development draft','i');
 return marker.test(String(text))||legacy.test(String(text));
}
module.exports={nextStage,DRAFT_GUIDE,FULL_GUIDE,hideDraftMarkers,visibleDraftMarkers};
