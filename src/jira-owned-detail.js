'use strict';

// Recheck the live detail response against the independently verified local
// publication, including its reporter, parent and unique publication marker.
function verified(issue, owned, projectKey, accountId) {
 const f=issue?.fields||{};
 const marker=labels=>(Array.isArray(labels)?labels:[]).filter(x=>typeof x==='string'&&/^atgv-[a-f0-9]{24}$/.test(x));
 const expected=marker(owned?.labels),actual=marker(f.labels);
 return !!owned?.verifiedOwnedPublication&&issue?.key===owned.key&&String(issue.id||'')===String(owned.id||'')&&
  !!String(issue.id||'')&&f.project?.key===projectKey&&f.reporter?.accountId===accountId&&
  owned.reporterId===accountId&&String(f.parent?.key||'')===String(owned.parentKey||'')&&
  String(f.issuetype?.name||'')===String(owned.type||'')&&expected.length===1&&actual.length===1&&expected[0]===actual[0];
}
module.exports={verified};
