#!/usr/bin/env bash
set -euo pipefail
umask 077
BASE="${ATGV_SERVER_BASE:?Run via run.sh}"
python3 - "$BASE" <<'PY'
import json,os,pathlib,re,sys,time
base=pathlib.Path(sys.argv[1])
home=base.parent
if base.name!='extension-library' or home.resolve()!=pathlib.Path.home().resolve():
    sys.exit('Cleanup requires the extension-library directory immediately under the current home.')
if base.is_symlink() or (base/'logs').is_symlink() or (home/'logs').is_symlink():
    sys.exit('Unsafe cleanup destination.')
# Preserve every moved file in a private, unique quarantine; never overwrite or delete.
import tempfile
archive=base/'cleanup-archive'
if archive.is_symlink():sys.exit('Unsafe cleanup archive.')
archive.mkdir(mode=0o700,exist_ok=True)
if not archive.is_dir() or archive.stat().st_uid!=os.getuid():sys.exit('Unsafe cleanup archive owner.')
dest=pathlib.Path(tempfile.mkdtemp(prefix='cleanup-',dir=archive))
moved=[]
def manifest():
    (dest/'manifest.json').write_text(json.dumps({'moved':moved,'source':str(home),'policy':'preserved; no deletion'},indent=2)+'\n')
def move(name, source=None):
    p=source if source is not None else home/name
    if not p.exists() or p.is_symlink():
        return
    if p.stat().st_uid!=os.getuid():
        print('REVIEW ownership:',name);return
    if (dest/name).exists():
        raise RuntimeError('Destination already exists.')
    p.rename(dest/name)
    moved.append({'source':str(p),'destination':str(dest/name)})
    manifest()
    print('MOVED:',name)
def regular(name):
    p=home/name
    return p.is_file() and not p.is_symlink()
manifest()
for name in ('check-atgv-linux.sh','audit-atgv-linux.sh'):
    if regular(name):move(name)
# The canonical launcher and credentials now live in the parent home.
for name in ('server-runner.sh','install-atgv-linux.sh','build-atgv-release.sh'):
    if regular(name):
        q=home/name
        if q.stat().st_size<=1024*1024 and 'ATGV' in q.read_text(errors='replace')[:8192]:move(name)
for name in ('atgv-audit-reports','atgv-testing'):
    p=home/name
    if p.is_dir() and not p.is_symlink():move(name)
# Only consolidate the generic test-logs directory when it contains known ATGV artifacts.
p=home/'test-logs'
if p.is_dir() and not p.is_symlink():
    if all(x.is_file() and not x.is_symlink() and (x.name in ('all-tests.log','system-info.log') or x.name.startswith('atgv-')) for x in p.iterdir()):move('test-logs')
    else:print('REVIEW mixed test-logs; preserved.')
# npm files at /root may belong to another service. Move only an unambiguous
# testing-tools manifest, with no scripts or workspaces, and all siblings together.
try:
    if regular('package.json'):
        data=json.loads((home/'package.json').read_text())
        keys=set(data.get('dependencies',{}))|set(data.get('devDependencies',{}))
        allowed={'@vscode/test-electron','@vscode/test-cli','@playwright/test','playwright','playwright-core'}
        siblings=[home/n for n in ('package.json','package-lock.json','node_modules')]
        if keys and keys<=allowed and not data.get('scripts') and not data.get('workspaces') and all(not p.is_symlink() and (not p.exists() or p.stat().st_uid==os.getuid()) for p in siblings):
            for p in siblings:move(p.name)
        else:print('REVIEW home npm manifest is not exclusively ATGV test tools; preserved.')
except (ValueError,OSError,TypeError):print('REVIEW home npm files; preserved.')
import subprocess
for repo in ('aiatech-assist','tech-stacks-skills'):
    checkout=base/repo
    q=checkout/'test-logs'
    if not checkout.is_symlink() and q.is_dir() and not q.is_symlink():
        result=subprocess.run(['git','-C',str(checkout),'ls-files','--','test-logs'],capture_output=True,text=True)
        if result.returncode==0 and not result.stdout.strip() and all(x.is_file() and not x.is_symlink() and x.suffix=='.log' for x in q.iterdir()):
            move(repo+'-test-logs',q)
        else:print('REVIEW repository test-logs:',repo)
# Consolidate legacy regular ATGV log files with their issue receipts.
# Preserve collisions, symlinks, unrelated files and old directories.
legacy=base/'logs'
central=home/'logs'
if legacy.is_dir() and not legacy.is_symlink():
    if central.is_symlink() or not central.is_dir() or central.stat().st_uid!=os.getuid():
        sys.exit('Unsafe central log directory.')
    valid=re.compile(r'(?:build-atgv-release-\d{8}-\d{6}-\d+-release|server-[A-Za-z0-9_-]+|run-[A-Za-z0-9_-]+)\.log')
    for q in sorted(legacy.iterdir()):
        if not valid.fullmatch(q.name):continue
        pair=[q]
        receipt=legacy/(q.name+'.json')
        if receipt.exists() or receipt.is_symlink():pair.append(receipt)
        if any(x.is_symlink() or not x.is_file() or x.stat().st_uid!=os.getuid() or (central/x.name).exists() or (central/x.name).is_symlink() for x in pair):
            print('REVIEW legacy log collision or ownership:',q.name);continue
        for x in pair:
            target=central/x.name
            x.rename(target)
            moved.append({'source':str(x),'destination':str(target)})
            manifest()
            print('MOVED LOG:',x.name)
    if any(legacy.iterdir()): print('REVIEW remaining legacy logs:',legacy)
# Preserve the canonical launcher and both credential directories.
if (base/'run.sh').exists():print('REVIEW legacy extension-library/run.sh; migrate cron to ~/run.sh before archiving.')
if (base/'credentials').exists():print('REVIEW legacy extension-library/credentials; migrate to ~/credentials without overwriting.')
manifest()
print('Cleanup archive:',dest)
print('Repositories, credential stores, system files, and unresolved logs preserved.')
PY
