'use strict';
// Read ATGV GitHub issue status without requesting write permissions or exposing raw issue bodies.
const crypto = require('node:crypto');
const { REPOSITORIES } = require('./github-user-issue-reporter');
const CATEGORIES = new Set(['error', 'ui', 'process', 'performance', 'improvement']);
const SCREENS = new Set(['overview', 'landing', 'start', 'settings', 'work', 'myWork', 'discovery', 'workspace', 'developer', 'architect', 'design', 'testing', 'catalog', 'library', 'other']);
const PLATFORMS = new Set(['win32', 'darwin', 'linux', 'other']);
const CODES = new Set(['INVALID_AI_MANIFEST', 'CONNECTION_FAILURE', 'PORT_IN_USE', 'SQLITE_RUNTIME', 'ACCESS_FAILURE', 'USER_REPORTED']);
const FIELDS = ['schema','source','target','category','screen','version','platform','errorCode','count','fingerprint'];
const MARKER = '<!-- ATGV-USER-REPORT-V1 -->';
const FENCE = String.fromCharCode(96).repeat(3);

// Construct issue links from fixed repositories and validated issue numbers.
function issueUrl(repository, number) {
    if (!REPOSITORIES.includes(repository) || !Number.isSafeInteger(number) || number < 1) return '';
    return 'https://github.com/' + repository + '/issues/' + number;
}

// Accept only the known structured report envelope, never raw prose.
function readMetadata(body) {
    if (typeof body !== 'string' || body.length > 24000) return null;
    const lines = body.replace(/\r\n/g, '\n').split('\n');
    if (lines[0] !== MARKER || lines[1] !== 'Sanitized ATGV diagnostic metadata:' || lines[2] !== '' || lines[3] !== FENCE+'json') return null;
    const end = lines.indexOf(FENCE, 4);
    if (end < 5) return null;
    const raw = lines.slice(4, end).join('\n');
    if (raw.length > 4096) return null;
    try {
        const m = JSON.parse(raw);
        if (!m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).length !== FIELDS.length || !FIELDS.every(k=>Object.hasOwn(m,k))) return null;
        if (m.schema!==1 || m.source!=='atgv-user-reported' || !['extension','library'].includes(m.target) ||
            !CATEGORIES.has(m.category) || !SCREENS.has(m.screen) || !PLATFORMS.has(m.platform) || !CODES.has(m.errorCode) ||
            typeof m.version!=='string' || !/^(?:\d{1,2}\.\d{1,2}\.\d{1,2}|unknown)$/.test(m.version) ||
            typeof m.fingerprint!=='string' || !/^[a-f0-9]{64}$/.test(m.fingerprint) ||
            !Number.isSafeInteger(m.count) || m.count<1 || m.count>100000) return null;
        if(m.errorCode!=='USER_REPORTED' && crypto.createHash('sha256').update([m.target,m.category,m.screen,m.errorCode].join('|')).digest('hex')!==m.fingerprint) return null;
        return m;
    } catch { return null; }
}

// Derive lifecycle state from GitHub state and maintainer-controlled labels.
function normalizeIssue(repository, item) {
    if (!item || item.pull_request || !issueUrl(repository,item.number) || typeof item.title!=='string' ||
        !item.title.startsWith('[ATGV user-reported]') || !['open','closed'].includes(item.state)) return null;
    const data = readMetadata(item.body);
    const valid = data && item.title === '[ATGV user-reported] '+data.errorCode+' · '+data.category;
    const labels = new Set(Array.isArray(item.labels)?item.labels.map(l=>l?.name):[]);
    let statusCode='open',status='Open';
    if(item.state==='closed'){statusCode='closed';status=item.state_reason==='completed'?'Closed · completed':item.state_reason==='not_planned'?'Closed · not planned':'Closed';}
    else if(!valid){statusCode='review';status='Needs review';}
    else if(labels.has('atgv-pending-release')){statusCode='pending';status='Pending release';}
    else if(labels.has('atgv-approved')){statusCode='approved';status='Approved';}
    const updatedAt=typeof item.updated_at==='string'&&Number.isFinite(Date.parse(item.updated_at))?new Date(item.updated_at).toISOString():'';
    return {repository,number:item.number,statusCode,status,updatedAt,errorCode:valid?data.errorCode:'UNCLASSIFIED',category:valid?data.category:'unknown',screen:valid?data.screen:'',version:valid?data.version:'unknown',platform:valid?data.platform:'other'};
}

// Request one fixed GitHub issues page using read credentials only.
async function page(repository, number, token, request) {
    const headers={Accept:'application/vnd.github+json','User-Agent':'ATGV-AIATECH-Assist','X-GitHub-Api-Version':'2022-11-28'};
    if(token) headers.Authorization='Bearer '+token;
    try{
        const response=await request('https://api.github.com/repos/'+repository+'/issues?state=all&sort=updated&direction=desc&per_page=100&page='+number,{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(10000)});
        if(!response.ok)return {error:'HTTP '+Number(response.status||0),status:Number(response.status||0)};
        const rows=await response.json();
        return Array.isArray(rows)?{rows}:{error:'Invalid GitHub response',status:0};
    }catch{return {error:'Network or proxy unavailable',status:0};}
}

// Paginate open and closed issues independently for each source, retaining partial data on failures.
async function loadRepository(repository, token, request) {
    const rows=new Map();
    let credential=token, result;
    for(let number=1;number<=100;number++){
        result=await page(repository,number,credential,request);
        if(number===1&&result.error&&credential){
            credential='';result=await page(repository,number,credential,request);
        }
        if(result.error)return {rows:[...rows.values()],source:{repository,count:rows.size,status:number===1?'unavailable':'partial',message:result.error}};
        for(const issue of result.rows){
            const row=normalizeIssue(repository,issue);
            if(row)rows.set(row.number,row);
        }
        if(result.rows.length<100)return {rows:[...rows.values()],source:{repository,count:rows.size,status:'ok'}};
    }
    return {rows:[...rows.values()],source:{repository,count:rows.size,status:'partial',message:'10,000 issue scan limit reached'}};
}

// Fetch both repositories in parallel, with a public read fallback for restricted tokens.
async function load({getToken=async()=>'',request=globalThis.fetch}={}) {
    let token='';
    try{token=await getToken()||'';}catch{}
    const results=await Promise.all(REPOSITORIES.map(repository=>loadRepository(repository,token,request)));
    return {rows:results.flatMap(r=>r.rows).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.repository.localeCompare(b.repository)||b.number-a.number),sources:results.map(r=>r.source)};
}
module.exports={load,issueUrl,normalizeIssue,readMetadata};
