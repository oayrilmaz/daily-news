"""Conservative one-time/static archive reader migration. Original URLs stay intact.
No network calls, no new facts, no fabricated dates or source links.
Run only on public generated article directories; original HTML remains in Git history.
"""
from pathlib import Path
from datetime import datetime, timezone
from urllib.parse import urlsplit, urljoin
from html import escape
import json, re, sys
from bs4 import BeautifulSoup
ROOT=Path(__file__).resolve().parent.parent
ORIGIN='https://ptdtoday.com'
IMAGE=ORIGIN+'/assets/ptd-share-v3.png'
MARK='<!-- PTD-EDITORIAL-ARCHIVE-V1 -->'
DATE=re.compile(r'\b20\d\d-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d))?\b')
PATH=re.compile(r'^/(?:articles|ai|ai-news)/[\w-]+\.html$')
def e(s):return escape(str(s or ''),quote=True)
def tidy(s):return ' '.join(str(s or '').split())
def safe_link(raw):
    try:
        if not raw or raw.startswith('#') or '\\' in raw or len(raw)>1800:return None
        u=urlsplit(urljoin(ORIGIN+'/',raw))
        if u.scheme!='https' or not u.hostname or u.username or u.password or u.port:return None
        if u.hostname=='ptdtoday.com':
            if u.path in ('/','/index.html','/room.html','/media.html','/groups.html','/ai.html','/support.html','/terms.html','/privacy.html'):return None
            # Old interactive graph routes are not factual references. Preserve
            # them as related archive links, not source evidence.
        return u.geturl()
    except ValueError:return None

def getmeta(s,key):
    tag=s.find('meta',attrs={'name':key}) or s.find('meta',attrs={'property':key})
    return tidy(tag.get('content','')) if tag else ''

def date_of(s,meta):
    for value in [getmeta(s,'ptd-archive-date'),getmeta(s,'article:published_time'),meta]:
        m=DATE.search(value)
        if not m:continue
        v=m.group(0)
        try:datetime.fromisoformat(v.replace('Z','+00:00'));return v
        except ValueError:pass
    return ''

def nice_date(d):
    if not d:return 'Original publication date unavailable'
    x=datetime.fromisoformat(d.replace('Z','+00:00'))
    if 'T' not in d:return x.strftime('%B %d, %Y')
    if x.tzinfo:x=x.astimezone(timezone.utc)
    return x.strftime('%B %d, %Y · %H:%M UTC')

def collect(path,root):
    raw=path.read_text(encoding='utf-8');s=BeautifulSoup(raw,'html.parser');route='/'+path.relative_to(root).as_posix()
    if not PATH.fullmatch(route):return None,None
    if getmeta(s,'ptd-article-id')==route and MARK not in raw and route.startswith('/ai-news/'):
        # New source-reviewed pages are generated in the final template.
        return None,None
    if MARK in raw:
        return None,{'url':route,'title':getmeta(s,'og:title').removeprefix('Archive: '),'created_at':getmeta(s,'ptd-archive-date'),'category':getmeta(s,'ptd-archive-category'),'region':getmeta(s,'ptd-archive-region'),'archive_kind':getmeta(s,'ptd-archive-kind')}
    h=next((x for x in s.select('h1') if 'brand' not in x.get('class',[]) and not x.find_parent(['header','nav'])),None)
    if not h:return None,None
    title=tidy(h.get_text(' ',strip=True));meta=s.select_one('.meta,.ptd-meta,.kicker');meta=tidy(meta.get_text(' ',strip=True)) if meta else ''
    date=date_of(s,meta)
    # Earlier AI-news template has a real publication time element.
    if not date and s.find('time'):date=date_of(s,s.find('time').get('datetime',''))
    parts=[tidy(x) for x in re.split('[•·]',meta) if tidy(x)]
    category=parts[0] if parts else 'Historical AI';region=parts[1] if len(parts)>1 and not DATE.search(parts[1]) else ''
    kind='earlier brief' if route.startswith('/ai-news/') else 'scenario'
    if kind=='earlier brief':category=parts[1] if len(parts)>1 else 'Earlier AI news';region=''
    # Prefer the actual article container. Old wrap-only pages have nav/footer
    # removed before extraction. Do not interpret scripts or inline HTML.
    content=s.select_one('main.ptd-reading, article, main.article-wrap, .wrap') or s.body
    if not content:return None,None
    links=[];seen=set()
    for a in content.select('a[href]'):
        u=safe_link(a.get('href'));label=tidy(a.get_text(' ',strip=True))
        if u and u not in seen and label and not a.find_parent(['header','nav','footer']) and not re.search(r'^(back|share|copy link)',label,re.I):
            seen.add(u);links.append((u,label))
    for x in list(content.select('header,nav,footer,script,style,button,form,.footer,.actions,.btnRow,.chips,.butterfly,.confidenceInspector,.confidence,.confidencePanel,.ptd-sitebar,.ptd-footer,.ptd-article-share')):x.decompose()
    prose=[];used=set()
    def add(tag,txt):
        txt=tidy(txt)
        if not txt or txt in used or txt==title or txt==meta:return
        used.add(txt);prose.append((tag,txt))
    if kind=='earlier brief':
        # The old factual brief was based on headline metadata only. Keep
        # its original text and links, but don't elevate it to new reporting.
        for p in content.select('p'):
            if 'ptd-meta' in p.get('class',[]) or p.find('a') and len(p.get_text(strip=True))<65:continue
            add('p',p.get_text(' ',strip=True))
    else:
        for x in content.select('p,h2,h3,.subhead,.eyebrow,li,.why > div'):
            if x.find_parent(['li','details']) or x.find_parent(class_=['evidenceBox','rippleStack']):continue
            cls=x.get('class',[]);t=tidy(x.get_text(' ',strip=True))
            if x.name in ('h2','h3') or 'subhead' in cls or 'eyebrow' in cls:
                if re.search(r'why cosmos noticed|what is driving|what to watch|why it matters|watchlist|known unknowns|key points|action|tl;dr',t,re.I):
                    t=re.sub(r'why cosmos noticed this today','Original scenario context',t,flags=re.I)
                    add('h2',t)
                continue
            if x.name=='li':add('li',t)
            else:add('p',t)
    if not any(t in ('p','li') for t,_ in prose):
        desc=getmeta(s,'description');add('p',desc)
    if not prose:return None,None
    rendered=[];inlist=False
    for tag,t in prose:
        if tag=='li' and not inlist:rendered.append('<ul>');inlist=True
        if tag!='li' and inlist:rendered.append('</ul>');inlist=False
        rendered.append(f'<{tag}>{e(t)}</{tag}>')
    if inlist:rendered.append('</ul>')
    desc='Archived AI scenario — historical, unverified analysis. Not a report of an established event.' if kind=='scenario' else 'Earlier AI brief based on headline metadata; not independently source-reviewed under the current standard.'
    external=[(u,l) for u,l in links if urlsplit(u).hostname!='ptdtoday.com'];internal=[(u,l) for u,l in links if urlsplit(u).hostname=='ptdtoday.com']
    def list_links(rows):return '<ul>'+''.join(f'<li><a href="{e(u)}" rel="noopener noreferrer" target="_blank">{e(l)} ↗</a></li>' for u,l in rows)+'</ul>'
    sources=(list_links(external) if external else '<p class="ptd-note">No external source links were supplied in the original article. Its factual basis has not been established.</p>')
    related=('<h2>Related archive links</h2>'+list_links(internal)) if internal else ''
    url=ORIGIN+route
    # The original title and direct URL are retained. Social cards explicitly
    # label the historical status, and noindex discourages new discovery.
    result=f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>{e(title)} — PTD Today archive</title><meta name="robots" content="noindex,follow"><meta name="description" content="{e(desc)}"><link rel="canonical" href="{e(url)}"><meta name="ptd-article-id" content="{e(route)}"><meta name="ptd-archive-date" content="{e(date)}"><meta name="ptd-archive-category" content="{e(category)}"><meta name="ptd-archive-region" content="{e(region)}"><meta name="ptd-archive-kind" content="{e(kind)}"><meta property="og:type" content="article"><meta property="og:title" content="Archive: {e(title)}"><meta property="og:description" content="{e(desc)}"><meta property="og:url" content="{e(url)}"><meta property="og:site_name" content="PTD Today"><meta property="og:image" content="{IMAGE}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="{IMAGE}"><link rel="icon" href="/assets/favicon.svg"><link rel="stylesheet" href="/assets/ptd-identity.css?v=3"><link rel="stylesheet" href="/assets/ptd-editorial.css?v=1"><script defer src="/assets/ptd-public.js?v=1"></script><script defer src="/assets/ptd-engagement-config.js?v=1"></script><script defer src="/assets/ptd-engagement.js?v=1"></script>{MARK}</head><body class="ptd-editorial ptd-reader"><header class="ptd-sitebar"><div class="ptd-brand-group"><a class="ptd-brand" href="/">PTD TODAY <span style="color:#ff6b00">✳</span></a><span class="ptd-company">A PASSKOD, LLC platform</span></div><a class="ptd-headlink" href="/">‹ Timeline</a></header><main class="ptd-reading"><article><p class="ptd-kicker">ARCHIVE · {e(category)}</p><h1>{e(title)}</h1><p class="ptd-byline">PTD Today · {e(nice_date(date))}</p><p class="ptd-archive-note">{e(desc)} The original narrative is retained as historical context, not current news.</p><div class="ptd-prose">{''.join(rendered)}</div><section class="ptd-sources"><h2>Original references (not reverified)</h2>{sources}{related}<p class="ptd-note"><a href="/support.html">Report a correction or rights concern</a>.</p></section></article><div data-ptd-discussion></div><noscript><p><a href="{e(url)}">Permanent article link</a></p></noscript></main><footer class="ptd-footer"><a href="/">Timeline</a> · <a href="/archive.html">Archive</a> · <a href="/privacy.html">Privacy</a> · <a href="/support.html">Support</a></footer></body></html>'''
    return result,{'url':route,'title':title,'created_at':date,'category':category,'region':region,'archive_kind':kind}

def migrate(root=ROOT):
    rows=[];changed=0;skipped=[]
    for directory in ('articles','ai','ai-news'):
        for p in sorted((root/directory).glob('*.html')):
            result,row=collect(p,root)
            if row:rows.append(row)
            elif not directory=='ai-news':skipped.append(p.name)
            if result is not None:p.write_text(result,encoding='utf-8');changed+=1
    # Preserve exact geographic metadata where the original historical feed
    # has it. Dates absent in the original article remain absent.
    history=root/'data/ptd-timeline-history.json'
    if history.exists():
        data=json.loads(history.read_text(encoding='utf-8'));by={r.get('development_id') or r.get('id'):r for r in data.get('items',[])}
        for row in rows:
            old=by.get(Path(row['url']).stem)
            if old:
                for k in ('category','region','countries'):
                    if old.get(k):row[k]=old[k]
                if not row['created_at'] and old.get('created_at'):row['created_at']=old['created_at']
    rows.sort(key=lambda x:(x['created_at'],x['url']),reverse=True)
    (root/'data').mkdir(exist_ok=True)
    (root/'data/ptd-archive-index.json').write_text(json.dumps({'version':1,'items':rows},ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
    print(f'Archive reader: {changed} rewritten, {len(rows)} indexed, {len(skipped)} not recognized (unchanged).')
    if skipped:print('::warning::Unrecognized archive pages retained unchanged: '+', '.join(skipped[:12]))
    return changed,rows
if __name__=='__main__':migrate()
