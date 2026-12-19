"""Apply shared PTD identity to existing and generated public pages, without altering editorial data."""
from pathlib import Path
import json, re, sys, hashlib, base64, html
from urllib.parse import urlparse
from ptd_share_policy import apply_file, clean_feed, IMAGE, FEEDS
ROOT=Path(__file__).resolve().parent.parent
MARK='<!-- PTD-IDENTITY-V1 -->'
SNIPPET=MARK+'\n<link rel="stylesheet" href="/assets/ptd-identity.css?v=1">\n<link id="ptd-theme" rel="stylesheet" href="/assets/ptd-legacy.css?v=1">\n<script defer src="/assets/ptd-legacy.js?v=1"></script>\n<script defer src="/assets/ptd-public.js?v=1"></script>\n'
READ_DIRS=('articles','ai','media','q','s','explore','x','partners')
REDIRECT_DIRS=('map-share','outlook-share','summary-share')
APPS={'cosmos-next.html','cosmos.html','cosmos-original-home.html','cosmos-together-lab.html','q.html'}
EXCLUDE={'index.html','article.html'}
def process(path,kind):
    raw=path.read_bytes()
    s=raw.decode('utf-8')
    # Public generated pages receive the owned share image even if the design
    # was already applied. Never modify private account/app surfaces.
    changed=False
    if path.parent!=ROOT and path.relative_to(ROOT).parts[0] in READ_DIRS+REDIRECT_DIRS:
        changed=apply_file(path,replace_images=path.relative_to(ROOT).parts[0] in ('s','media','q','ai','articles'))
        s=path.read_bytes().decode('utf-8')
    if MARK in s: return changed
    if not re.search(r'</head\s*>',s,re.I) or not re.search(r'<html\b',s,re.I): return False
    # Keep existing canonical / Open Graph / structured data and original routes. 
    s=re.sub(r'<html\b',f'<html data-ptd-surface="{kind}"',s,count=1,flags=re.I)
    s=re.sub(r'</head\s*>',lambda m:SNIPPET+m.group(),s,count=1,flags=re.I)
    path.write_bytes(s.encode('utf-8')); return True

def create_news_links():
    """Complete the public source URL map, including archived articles without share IDs."""
    mapped={}
    for name in ('news.json','7d.json','news_archive.json'):
        f=ROOT/'data'/name
        if not f.exists():continue
        d=json.loads(f.read_text(encoding='utf-8'))
        for item in d if isinstance(d,list) else d.get('items',[]):
            url=item.get('url');title=item.get('title')
            if not isinstance(url,str) or not isinstance(title,str):continue
            u=urlparse(url)
            if u.scheme not in ('http','https') or not u.netloc or u.username or u.password:continue
            if url in mapped:continue
            sid=base64.urlsafe_b64encode(hashlib.sha1(url.encode()).digest()).decode().rstrip('=')[:10]
            original=item.get('sid')
            if isinstance(original,str) and re.fullmatch(r'[A-Za-z0-9_-]+',original) and (ROOT/'s'/original/'index.html').exists():sid=original
            # build.mjs produces all new eligible YouTube share pages. Keep
            # historical permalinks working without creating links from old RSS.
            if (item.get('type')=='video' or re.search(r'(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|youtubeeducation\.com)\.?$',u.hostname or '')):
                if not (ROOT/'s'/sid/'index.html').is_file():continue
            relative=f'/s/{sid}/'
            mapped[url]={'share':relative,**{k:item[k] for k in ('publisher','category','published') if k in item}}
            p=ROOT/'s'/sid/'index.html'
            if p.exists():continue
            esc=lambda x:html.escape(str(x or ''),quote=True)
            uri='https://ptdtoday.com'+relative
            image=IMAGE
            desc='Original source: '+str(item.get('publisher') or u.hostname)
            p.parent.mkdir(parents=True,exist_ok=True)
            p.write_text(f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,follow"><title>{esc(title)} — PTD Today</title><link rel="canonical" href="{uri}"><meta name="description" content="{esc(desc)}"><meta property="og:title" content="{esc(title)}"><meta property="og:description" content="{esc(desc)}"><meta property="og:type" content="article"><meta property="og:url" content="{uri}"><meta property="og:site_name" content="PTD Today"><meta property="og:image" content="{esc(image)}"><meta name="twitter:card" content="summary_large_image"><link rel="stylesheet" href="/assets/main.css"><script async src="https://www.googletagmanager.com/gtag/js?id=G-TVKD1RLFE5"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){{dataLayer.push(arguments)}}gtag('js',new Date());gtag('config','G-TVKD1RLFE5');</script></head><body><main class="wrap"><h1>{esc(title)}</h1><p>{esc(desc)}</p><a class="btn" href="{esc(url)}" target="_blank" rel="noopener noreferrer">Open original source ↗</a><p>Read the original report at the publisher.</p></main></body></html>""",encoding='utf-8')
    (ROOT/'data/ptd-news-links.json').write_text(json.dumps(mapped,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
    print(f'Public news share links: {len(mapped)}')

def main():
    scopes=set(sys.argv[1:]) or {'all'}
    count=0; checked=0
    if 'all' in scopes:
        for path in sorted(ROOT.glob('*.html')):
            if path.name in EXCLUDE or path.name.startswith('passkod-3d-lab'): continue
            checked+=1;count+=process(path,'app' if path.name in APPS else 'section')
        scopes=set(READ_DIRS+REDIRECT_DIRS)
    if 's' in scopes:
        create_news_links()
        for name in FEEDS:clean_feed(ROOT/'data'/name)
    if 'public' in scopes:
        path=ROOT/'cosmos-public-moments.html'
        if path.exists():checked+=1;count+=process(path,'section')
    if 'trends' in scopes:
        for path in sorted((ROOT/'q/trends').glob('*.html')):
            checked+=1;count+=process(path,'section' if path.name=='index.html' else 'reading')
    for directory in sorted(scopes & set(READ_DIRS+REDIRECT_DIRS)):
        for path in sorted((ROOT/directory).rglob('*.html')):
            kind='section' if (path.name=='index.html' and directory!='s') or directory in REDIRECT_DIRS else 'reading'
            # s/.../index.html are content landing pages, not directory indexes.
            checked+=1;count+=process(path,kind)
    print(f'PTD identity: {count} updated, {checked} checked')
    if scopes & {'articles'}:
        source=ROOT/'knowledge/developments.json'
        if source.exists():
            payload=json.loads(source.read_text(encoding='utf-8'))
            rows=[]
            for r in payload.get('developments',[]):
                ident=r.get('development_id') or r.get('id')
                if not isinstance(ident,str) or not re.fullmatch(r'dev_[a-zA-Z0-9_-]+',ident): continue
                if not (ROOT/'articles'/f'{ident}.html').exists():continue
                rows.append({k:r[k] for k in ('id','development_id','created_at','category','region','countries','title','summary') if k in r})
            (ROOT/'data/ptd-timeline-history.json').write_text(json.dumps({'items':rows},ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
            print(f'Public scenario timeline index: {len(rows)} historical entries')
if __name__=='__main__': main()
