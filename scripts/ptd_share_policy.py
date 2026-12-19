"""Use an owned, versioned social card for generated public PTD pages.
No private moments, account data, source text or canonical URLs are changed.
Idempotent; no network calls. Existing article URLs remain valid.
"""
from pathlib import Path
import json
import re

ROOT = Path(__file__).resolve().parent.parent
IMAGE = 'https://ptdtoday.com/assets/ptd-share-v3.png'
DIRS = ('articles','ai','media','q','s','world','map-share','outlook-share','summary-share')
ROOT_PAGES = ('index.html','article.html','intelligence.html','media.html','cosmos-public-moments.html','groups.html','room.html')
FEEDS = ('news.json','7d.json','news_archive.json','shortlinks.json','media.json')
TAG = r'''(?:[^>"']|"[^"]*"|'[^']*')*'''
ATTR = re.compile(r'''([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))''')
META = re.compile(r'<meta\b'+TAG+r'>',re.I)
IMG = re.compile(r'<img\b'+TAG+r'>',re.I)
LINK = re.compile(r'<link\b'+TAG+r'>',re.I)
MARK = '<!-- PTD-OWNED-SHARE-V3 -->'
END = '<!-- /PTD-OWNED-SHARE-V3 -->'
BLOCK = MARK+'\n'+f'''<meta property="og:image" content="{IMAGE}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="PTD Today — AI-powered global news and intelligence">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="{IMAGE}">
<meta name="twitter:image:alt" content="PTD Today — AI-powered global news and intelligence">
'''+END+'\n'

def attrs(tag):
    return {m[1].lower():next(v for v in m.groups()[1:] if v is not None) for m in ATTR.finditer(tag)}

def clean_html(text, replace_images=False):
    if not re.search(r'</head\s*>',text,re.I): return text
    # Restrict metadata edits to the document head. Remove prior generated
    # block as a unit, so repeated runs produce exactly the same bytes.
    head, sep, body = re.split(r'(</head\s*>)',text,maxsplit=1,flags=re.I)
    head = re.sub(re.escape(MARK)+r'.*?'+re.escape(END)+r'\r?\n?', '', head, flags=re.S)
    def meta(m):
        a=attrs(m[0]); key=(a.get('property') or a.get('name') or '').lower()
        return '' if key.startswith(('og:image','twitter:image')) or key=='twitter:card' else m[0]
    head=META.sub(meta,head)
    head=LINK.sub(lambda m:'' if attrs(m[0]).get('rel','').lower()=='image_src' else m[0],head)
    if replace_images:
        def img(m):
            a=attrs(m[0]); src=a.get('src','')
            if src==IMAGE and not any(k in a for k in ('srcset','data-src','data-srcset')):return m[0]
            # Static generated reading pages only. No publisher/YouTube image
            # is displayed by PTD; the original report/video link stays.
            # Keep layout-related attributes, never preserve alternate image URLs.
            from html import escape
            safe={k:v for k,v in a.items() if k in ('class','id','width','height','style','loading','decoding') and 'url(' not in v.lower()}
            tail=''.join(f' {k}="{escape(v,quote=True)}"' for k,v in safe.items())
            return f'<img src="{IMAGE}" alt="PTD Today branded illustration"{tail}>'
        body=IMG.sub(img,body)
    return head+BLOCK+sep+body

def apply_file(path, replace_images=False):
    if not path.is_file():return False
    old=path.read_bytes(); new=clean_html(old.decode('utf-8'),replace_images).encode('utf-8')
    if new==old:return False
    path.write_bytes(new);return True

def clean_feed(path):
    if not path.is_file():return False
    d=json.loads(path.read_text(encoding='utf-8')); changed=False
    def visit(x):
        nonlocal changed
        if isinstance(x,list):
            for v in x:visit(v)
        elif isinstance(x,dict):
            for k,v in list(x.items()):
                if k in ('image','thumbnail') and isinstance(v,str) and v and v!=IMAGE:
                    x[k]=IMAGE;changed=True
                elif isinstance(v,(list,dict)):visit(v)
    visit(d)
    if changed:path.write_text(json.dumps(d,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    return changed

def refresh(root=ROOT):
    count=0
    for name in ROOT_PAGES:count+=apply_file(root/name)
    for directory in DIRS:
        for path in sorted((root/directory).rglob('*.html')):
            count+=apply_file(path,replace_images=directory in ('s','media','q','ai','articles','world'))
    for name in FEEDS:count+=clean_feed(root/'data'/name)
    print(f'Owned share preview policy: {count} files updated.')
    return count

if __name__=='__main__':refresh()
