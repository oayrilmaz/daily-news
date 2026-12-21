"""Pass only a bounded edition or a fixed failure label back to the launcher."""
import json
import os
from pathlib import Path

labels=['tests','keys','videos','news','gate']
states=os.environ['PTD_STATUS'].split()
if len(states)!=len(labels):
    raise SystemExit('Unrecognized run status')
stage=next((step for step,status in zip(labels,states) if status!='success'),'ready')
out={'state':stage,'sha':os.environ['GITHUB_SHA'],'run':os.environ['GITHUB_RUN_ID']}
# Report fixed, bounded counters only. Never relay raw logs, drafts, source
# material, error messages or credentials from a rejected preview.
counts={}
if stage in ('news','gate','ready'):
    path=Path('preview-counts.json')
    if path.is_file() and not path.is_symlink() and path.stat().st_size<2048:
        try:
            data=json.loads(path.read_text(encoding='utf-8'))
            if isinstance(data,dict):
                for key in ('pairs','drafted','dependent_at_writing','different_events','valid',
                            'stories','extra_pairs','dependent','context','other','approved'):
                    value=data.get(key)
                    if type(value) is int and 0<=value<=32:
                        counts[key]=value
        except (ValueError,OSError):
            pass
    if counts:
        out['counts']=counts
if stage=='ready':
    paths=[Path(p) for p in ('data/ptd-ai-news.json','data/ptd-videos.json','sitemap-ptd-news.xml')]
    for name in ('ai-news','media'):
        paths.extend(sorted(Path(name).glob('*.html')))
    if any(p.is_symlink() or not p.is_file() for p in paths):
        raise SystemExit('Unexpected preview output')
    out['files']={p.as_posix():p.read_text(encoding='utf-8') for p in paths}
body=json.dumps(out,ensure_ascii=False,separators=(',',':')).encode('utf-8')
if len(body)>4000000:raise SystemExit('Unexpected result size')
with Path('result.json').open('xb') as f:f.write(body)
with Path(os.environ['GITHUB_STEP_SUMMARY']).open('a',encoding='utf-8') as f:
    print('Preview result — '+stage+'. No website change. This is a temporary test branch. Never merge the ptd-check branch.',file=f)
    if counts:
        print(' · '.join(k.replace('_',' ')+' '+str(v) for k,v in counts.items()),file=f)
