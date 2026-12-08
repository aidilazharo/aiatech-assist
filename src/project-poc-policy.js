'use strict';
// POC directories are reference-only history, not a role input or target.
// Match complete path segments, not words such as "epoch" or "pocket".
const names=new Set(['poc','proof-of-concept','proof_of_concept','proof of concept','proofofconcept']);
function isPocPath(value){return typeof value==='string'&&value.split(/[\\/]+/).some(segment=>names.has(segment.toLowerCase()));}
module.exports={isPocPath};
