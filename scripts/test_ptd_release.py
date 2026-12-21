"""Checks used on pull requests and before committing a scheduled edition."""
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
from ptd_slot import choose, UTC, dt


def check_policy(root):
    html=(root/'index.html').read_text(encoding='utf-8')
    timeline=(root/'assets/ptd-timeline.js').read_text(encoding='utf-8')
    banned=r'/(?:q|articles|s|ai|explore)/|/(?:media|archive|intelligence|article|room)\.html|ptd-archive-index|ptd-news-links|ptd-timeline-history|data/media\.json|data-lane="(?:questions|media|intelligence)"'
    assert not re.search(banned,html+timeline,re.I), "Legacy publication navigation or fetch"
    assert 'ptd_original_v1' in timeline and 'ptd-world.js' in html
    world=(root/'assets/ptd-world.js').read_text(encoding='utf-8')
    assert 'ptd-ai-news.json' in world and 'ptd-world-briefs.json' in world and not re.search(banned,world,re.I)
    for name in ('ptd-reader-refresh','social-queue-builder','cosmos-autonomous-publish','cosmos-editorial-publish'):
        assert not (root/'.github/workflows'/(name+'.yml')).exists(),name+' can recreate retired pages'
    for name in ('data/media.json','data/news.json','data/ptd-archive-index.json','data/ptd-news-links.json',
                 'data/ptd-timeline-history.json','data/news_archive.json','data/youtube_raw.json',
                 'archive.html','media.html','article.html','room.html','intelligence.html'):
        assert not (root/name).exists(), 'Retired route '+name
    for folder in ('q','s','articles','ai','summary-share','map-share','outlook-share','explore'):
        assert not any((root/folder).rglob('*.html')), 'Retired permalinks in '+folder
    assert not any((root/'data/briefs').glob('*.json')), 'Old editorial brief'
    if (root/'cosmos.html').exists():
        assert '/articles/' not in (root/'cosmos.html').read_text(encoding='utf-8'), 'Retired COSMOS links'
    for name in ('cosmos-public-timeline','cosmos-openai-qa-timeline','cosmos-business-discovery','cosmos-personal-discovery'):
        f=root/'data'/(name+'.json')
        if f.exists():
            d=json.loads(f.read_text(encoding='utf-8'))
            assert d.get('public_only') is True and d.get('items')==[], 'Non-empty editorial import feed'
    feed=(root/'data/ptd-ai-news.json').read_text(encoding='utf-8')
    data=json.loads(feed)
    assert data.get('public_only') is True and data.get('version')==1 and data['edition']=='ptd_original_v1'
    assert not re.search(r'https?:|www\.|"(?:sources|refs|why_refs|url|channel)"\s*:',feed,re.I)
    assert all(re.fullmatch('[a-f0-9]{64}',key) for key in data.get('used_keys',[]))
    assert isinstance(data.get('items'),list) and data['items'], 'An empty news edition cannot go live'
    pages=set()
    for x in data['items']:
        path=x['share']
        assert re.fullmatch('/ai-news/[a-f0-9]{24}\\.html',path) and path not in pages
        pages.add(path)
        assert x['id']==path.split('/')[-1][:-5] and x['publisher']=='PTD Today'
        assert x['visibility']=='public' and x['edition']==data['edition'] and x['evidence']=='source_review_v2'
        article=(root/path[1:]).read_text(encoding='utf-8')
        assert not re.search(r'(?i)ptd-cite|ptd-sources|#source-|<iframe|<video|\b(?:reuters|associated press|al jazeera|bloomberg|youtube|stack exchange|cnbc|cnn|bbc)\b',article)
        assert ('https://ptdtoday.com'+path) in article
        for url in re.findall(r'(?i)(?:href|src|content)=["\']((?:https?:)?//[^"\']+)',article):
            assert urlsplit(url).netloc=='ptdtoday.com'
    scheduled_pages=pages.copy()
    bulletin=(root/'data/ptd-world-briefs.json').read_text(encoding='utf-8')
    assert hashlib.sha256(bulletin.encode()).hexdigest()=='784e06186c213fe93fac03dc1fbe8e25c2f0f3b91d62798f5799173f3d8e73ea'
    assert not re.search(r'https?:|www\.|"(?:sources|refs|why_refs|url|channel|evidence)"\s*:',bulletin,re.I)
    issue=json.loads(bulletin)
    assert issue['public_only'] is True and len(issue['items'])==12
    for x in issue['items']:
        path=x['share']
        assert re.fullmatch('/ai-news/[a-f0-9]{24}\\.html',path) and path not in pages
        assert x['visibility']=='public' and x['type']=='world_brief' and x['as_of']==issue['as_of']
        page=(root/path[1:]).read_text(encoding='utf-8')
        assert 'WORLD BRIEF' in page and 'by automated review' not in page
        for url in re.findall(r'(?i)(?:href|src|content)=["\']((?:https?:)?//[^"\']+)',page):
            assert urlsplit(url).netloc=='ptdtoday.com'
        pages.add(path)
    assert pages=={'/'+p.relative_to(root).as_posix() for p in (root/'ai-news').rglob('*.html')},'Unlisted news page'
    for file in root.glob('sitemap*.xml'):
        urls=[node.text for node in ET.parse(file).iter() if node.tag.split('}')[-1]=='loc']
        assert not any(re.search(banned,u) for u in urls), 'Retired sitemap links'
        if file.name=='sitemap-ptd-news.xml':
            assert {'https://ptdtoday.com'+p for p in scheduled_pages}==set(urls)
    video=json.loads((root/'data/ptd-videos.json').read_text(encoding='utf-8'))
    assert video.get('version')==1 and video.get('public_only') is True
    assert isinstance(video.get('items'),list) and video['items'], 'An empty video feed cannot go live'
    video_pages=set()
    for v in video['items']:
        assert re.fullmatch(r'[A-Za-z0-9_-]{11}',v['id']) and v['min_views_met']==1000
        assert v['url']=='https://www.youtube.com/watch?v='+v['id'] and v['share']=='/media/'+v['id']+'.html'
        assert v['share'] not in video_pages, 'Duplicate video page'
        video_pages.add(v['share'])
        assert (root/v['share'][1:]).is_file()
    assert video_pages=={'/'+p.relative_to(root).as_posix() for p in (root/'media').rglob('*.html')}
    assert 'data-lane="mine"' in html and 'data-lane="videos"' in html
    assert 'record(\'question\'' in (root/'cosmos-next.html').read_text(encoding='utf-8')
    print('Publication audit passed.',len(pages),'PTD articles, no retired publications.')


def check_slots():
    now=dt.datetime(2026,12,21,12,17,tzinfo=UTC)
    def row(n,hour,state='completed'):
        return dict(id=n,event='schedule',status=state,head_branch='main',run_attempt=1,
                    created_at=f'2026-12-21T{hour:02d}:15:00Z')
    current=row(200,12,'in_progress')
    assert choose([current,row(100,6)],200,now)
    assert not choose([current,row(170,9)],200,now)
    assert not choose([current,row(170,10,'in_progress')],200,now)
    assert not choose([current],200,now.replace(hour=16))
    assert not choose([{**current,'run_attempt':2}],200,now)
    assert choose([current,{**row(180,8),'head_branch':'test'}],200,now)
    try:
        choose([row(88,11)],200,now)
    except ValueError:
        pass
    else:
        raise AssertionError("Missing run failed open")
    print('Scheduled window checks passed.')


if __name__=='__main__':
    if not __debug__:
        sys.exit('Checks require assertions.')
    check_slots()
    check_policy(ROOT)
