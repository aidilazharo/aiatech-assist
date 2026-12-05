#!/usr/bin/env bash
set -euo pipefail
umask 077
BASE="${ATGV_SERVER_BASE:?Run via run.sh}"
python3 - "${ATGV_SERVER_LOG_ROOT:?Run via run.sh}" <<'PY'
import hashlib,json,os,pathlib,re,subprocess,sys,tempfile
root=pathlib.Path(sys.argv[1])
repo='aidilazharo/aiatech-assist'
pattern=re.compile(r'(?:server-(?:full|package|headless|br|auto)-[0-9]{8}T[0-9]{6}Z-[A-Za-z0-9]+\.log|build-atgv-release-\d{8}-\d{6}-\d+-release\.log)')
def call(*args):
    p=subprocess.run(['gh',*args],capture_output=True,text=True,timeout=45)
    if p.returncode: raise RuntimeError('GitHub operation failed; evidence retained.')
    return p.stdout.strip()
def get(number):
    return json.loads(call('api','repos/'+repo+'/issues/'+str(number)))
def owned_regular(p):
    return not p.is_symlink() and p.is_file() and p.stat().st_uid==os.getuid()
def save(p,data):
    fd,tmp=tempfile.mkstemp(prefix='.issue-receipt-',dir=root)
    try:
        with os.fdopen(fd,'w') as f:json.dump(data,f,indent=2);f.write('\n')
        os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def marker_valid(row,title,marker):
    return row.get('title')==title and str(row.get('body','')).startswith(marker+'\n') and not row.get('pull_request')
failures=0
for meta in sorted(root.glob('*.log.json')):
    log=root/meta.name[:-5]
    if not pattern.fullmatch(log.name) or not owned_regular(meta) or meta.stat().st_size>65536:continue
    try:
        d=json.loads(meta.read_text())
        if d.get('schema')!=1 or d.get('log')!=log.name or d.get('mode') not in ('full','package','headless','br','auto') or not re.fullmatch(r'[a-f0-9]{40}',d.get('revision','')) or type(d.get('exit')) is not int:continue
        if not owned_regular(log) or d['exit'] in (0,2,3,130,143):continue
        if log.name.startswith('build-atgv-release-') and not d.get('issue'):
            with log.open(errors='replace') as f:
                if any(re.search(r'\bFALLBACK_ISSUE_(?:CREATED|UPDATED): ',line) for line in f):
                    print('Existing build fallback issue; evidence retained for its existing workflow.')
                    continue
        fp=hashlib.sha256(('|'.join((d['mode'],d['revision'],str(d['exit'])))).encode()).hexdigest()[:20]
        title='ATGV server '+d['mode']+' failure ['+fp+']'
        marker='<!-- ATGV-SERVER-REPORT-V1 '+fp+' -->'
        number=d.get('issue')
        if number is None:
            rows=json.loads(call('issue','list','--repo',repo,'--state','open','--limit','100','--search',fp+' in:title','--json','number,title,body'))
            matches=[r for r in rows if marker_valid(r,title,marker)]
            if matches:number=matches[0]['number']
            else:
                body='\n'.join((marker,'Automated server failure metadata. Raw logs, credentials, and BR content remain on the server.',
                    'Mode: '+d['mode'],'Source/launcher revision: '+d['revision'],'Exit code: '+str(d['exit']),
                    'Fingerprint: '+fp,'Reproduce the failure and verify the fix before closing as completed.'))
                url=call('issue','create','--repo',repo,'--title',title,'--body',body)
                match=re.fullmatch(r'https://github\.com/'+re.escape(repo)+r'/issues/([1-9]\d*)',url)
                if not match:raise RuntimeError('Issue creation response not verified.')
                number=int(match[1])
            if type(number) is not int or number<1:raise RuntimeError('Invalid issue number.')
            row=get(number)
            if not marker_valid(row,title,marker):raise RuntimeError('Issue identity mismatch.')
            d['issue']=number;save(meta,d)
            print('Linked local log to issue #'+str(number))
        if type(number) is not int or number<1:raise RuntimeError('Invalid issue reference.')
        row=get(number)
        if not marker_valid(row,title,marker):raise RuntimeError('Issue identity mismatch; local log retained.')
        if row.get('state')=='closed' and row.get('state_reason')=='completed':
            # Keep a durable receipt before deleting only the exact owned linked file.
            # A GitHub closure is maintainer evidence, not automatic test success.
            if not owned_regular(log):raise RuntimeError('Log changed during reconciliation.')
            d['resolved']=True;d['closed_at']=row.get('closed_at');save(meta,d)
            log.unlink()
            print('Removed resolved issue log #'+str(number)+'; receipt retained.')
    except Exception:
        failures+=1
        print('Issue reconciliation deferred for a local log; evidence retained.')
sys.exit(1 if failures else 0)
PY
