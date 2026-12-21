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
