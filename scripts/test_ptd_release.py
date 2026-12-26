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
from ptd_slot import choose, recovery_available, job_log, UTC, dt, skipped_note


DESK_EDITIONS = {
    'data/ptd-world-20261226.json': ('2026-12-26', 'a07e674d568c22852d76ee4a870951ef81b743bf70f80a9cce902c55f8d23114'),
    'data/ptd-world-20261223.json': ('2026-12-23', '3d1fb47e156235f551d6274b2bb96e4057d45a229fa95470ae26f922653bf76a'),
    'data/ptd-world-briefs.json': ('2026-12-21', '784e06186c213fe93fac03dc1fbe8e25c2f0f3b91d62798f5799173f3d8e73ea'),
    'data/ptd-world-20261222.json': ('2026-12-22', '6c8da3f9bf07445dbcb422d2df0c3daaf6725f2ab14daf4700bd50e9eb60f48d'),
}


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
    for file, (day, digest) in DESK_EDITIONS.items():
        bulletin=(root/file).read_text(encoding='utf-8')
        assert hashlib.sha256(bulletin.encode()).hexdigest()==digest
        assert not re.search(r'https?:|www\.|"(?:sources|refs|why_refs|url|channel|evidence)"\s*:',bulletin,re.I)
        issue=json.loads(bulletin)
        assert issue['as_of'][:10]==day and issue['edition']=='ptd_world_'+day.replace('-','')
        assert issue['public_only'] is True and len(issue['items'])==12
        for x in issue['items']:
            assert x['edition']==issue['edition'] and x['event_date']<=day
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



def check_editions(root):
    """Keep earlier PTD editions addressable when live publication rolls forward."""
    import subprocess

    def load(file, digest):
        text = (root / 'data' / file).read_text(encoding='utf-8').rstrip()+'\n'
        assert hashlib.sha256(text.encode()).hexdigest() == digest, 'Edition changed or truncated: '+file
        return json.loads(text)

    expected = '03e2cc002794651c3b3a2c0a6b17769afe4ba16672f54da041d98f5f83a0ca8b'
    index = load('ptd-editions-v1.json', expected)
    timeline = (root / 'assets/ptd-timeline.js').read_text(encoding='utf-8')
    assert 'ptd-editions-v1.json' in timeline and expected in timeline, 'Reader no longer points to the archive'
    assert 'ptd-timeline.js' in (root / 'index.html').read_text(encoding='utf-8')
    assert index['public_only'] is True and index['publisher']=='PTD Today' and index['version']==1
    ids, months = set(), {}
    for key, stamp, kind, title, topic, countries, region, basis in index['items']:
        assert re.fullmatch(r'[a-f0-9]{24}',key) and key not in ids and title.strip()
        assert kind in ('scenario','desk','headline','brief') and basis in ('publication','commit')
        assert dt.datetime.fromisoformat(stamp.replace('Z','+00:00')).tzinfo is not None
        ids.add(key)
        months.setdefault(stamp[:7],set()).add(key)
    assert len(ids)==2757 and set(index['months'])==set(months)
    for month, keys in months.items():
        issue = load('ptd-issue-'+month+'.json',index['months'][month])
        assert issue['month']==month and set(issue['bodies'])==keys, 'Missing article in '+month
        for text in issue['bodies'].values():
            assert text and all(tag in ('h','p','li') and value.strip() for tag,value in text)

    news = 'data/ptd-ai-news.json'
    for file in (news,*DESK_EDITIONS):
        items = json.loads((root / file).read_text(encoding='utf-8'))['items']
        assert not ids.intersection(x['id'] for x in items), 'Duplicate archived and current ID'
    # During scheduled publishing, HEAD is the edition still on the site.
    # Reject a rewritten date or a dropped story before committing the next run.
    if (root / '.git').exists():
        previous = subprocess.check_output(['git','-C',str(root),'show','HEAD:'+news])
        latest = json.loads((root / news).read_text(encoding='utf-8'))['items']
        dated = {x['id']:x['published_at'] for x in latest}
        for earlier in json.loads(previous)['items']:
            assert dated.get(earlier['id'])==earlier['published_at'], 'Lost or redated news: '+earlier['id']
    print('Publication history passed.',len(ids),'archived entries in',len(months),'monthly files.')


def check_slots():
    now=dt.datetime(2026,12,21,12,17,tzinfo=UTC)
    def row(n,hour,state='completed'):
        return dict(id=n,event='schedule',status=state,head_branch='main',run_attempt=1,
                    created_at=f'2026-12-21T{hour:02d}:15:00Z')
    assert 'No new article' in skipped_note(now, ['2026-12-21T07:59:59Z'])
    assert 'No new article' in skipped_note(now, ['2026-12-21T12:18:00Z'])
    assert '1 reviewed article' in skipped_note(now, ['2026-12-21T08:00:00Z'])
    current=row(200,12,'in_progress')
    assert choose([current,row(100,6)],200,now)
    assert not choose([current,row(170,9)],200,now)
    assert not choose([current,row(170,10,'in_progress')],200,now)
    assert not choose([current],200,now.replace(hour=16))
    rerun={**current,'run_attempt':2}
    assert not choose([rerun],200,now,attempt=2)
    failed={**row(170,9),'conclusion':'failure'}
    assert choose([current,failed],200,now)=='retry'
    assert choose([current,{**failed,'conclusion':'timed_out'}],200,now)=='retry'
    for status in ('success','cancelled','skipped',None):
        assert not choose([current,{**failed,'conclusion':status}],200,now)
    assert not choose([current,failed,{**failed,'id':172}],200,now)
    assert not choose([current,{**failed,'run_attempt':2}],200,now)
    assert not choose([current,failed],200,now,published=['2026-12-21T08:00:00Z'])
    assert not choose([current],200,now,published=['2026-12-21T10:40:00Z'])
    assert choose([current,failed],200,now,published=['2026-12-21T07:59:59Z'])=='retry'
    previous={**failed,'id':200}
    assert choose([rerun],200,now,attempt=2,previous=previous)=='retry'
    assert not choose([rerun],200,now,attempt=2,previous=failed)
    assert not choose([rerun],200,now,attempt=2,previous={**previous,'conclusion':'success'})
    assert not choose([rerun,failed],200,now,attempt=2,previous=previous)
    assert not choose([{**current,'run_attempt':3}],200,now,attempt=3,previous=previous)
    assert not choose([rerun],200,now,attempt=2,previous=previous,published=['2026-12-21T08:01:00Z'])
    assert choose([current,row(220,12,'queued')],200,now)=='primary'
    assert not choose([current,row(220,12,'in_progress')],200,now)
    assert choose([current,{**row(180,8),'head_branch':'test'}],200,now)
    try:
        choose([row(88,11)],200,now)
    except ValueError:
        pass
    else:
        raise AssertionError("Missing run failed open")
    assert not choose([current,failed],200,now,available=lambda first: False)
    assert choose([current,failed],200,now,available=lambda first: first==170)=='retry'
    assert not choose([rerun],200,now,attempt=2,previous=previous,available=lambda first: False)
    assert choose([rerun],200,now,attempt=2,previous=previous,available=lambda first: first==200)=='retry'
    step={'name':'Research real events and independently review source evidence','conclusion':'failure'}
    job={'id':333,'run_id':170,'run_attempt':1,'status':'completed','steps':[step]}
    def get(path):
        assert path=='/runs/170/attempts/1/jobs'
        return {'total_count':1,'jobs':[job]}
    stamp=b'2026-12-23T11:35:57.2782801Z '
    token=b'PTD scheduled recovery unused v1'
    def log(job_id):
        assert job_id==333
        return stamp+token+b'\r\n'
    assert recovery_available(170,get,log)
    from unittest.mock import patch
    with patch('ptd_slot.subprocess.check_output', return_value=stamp+token+b'\r\n') as capture:
        assert recovery_available(170,get,lambda ident:job_log('repos/example/news/actions', ident))
        capture.assert_called_once_with(['gh','api','--allow-escape-sequences',
                                        'repos/example/news/actions/jobs/333/logs'], timeout=30)
    for invalid in (b'',token,stamp+b'# '+token,stamp+token+b' extra',stamp+b'not authorized'):
        assert not recovery_available(170,get,lambda _:invalid)
    import subprocess
    def denied(_):
        raise subprocess.CalledProcessError(1,['gh','api','logs'])
    def timed_out(_):
        raise subprocess.TimeoutExpired(['gh','api','logs'],30)
    assert not recovery_available(170,get,denied)
    assert not recovery_available(170,get,timed_out)
    step['conclusion']='skipped'
    assert recovery_available(170,get,None)
    step['conclusion']='success'
    assert not recovery_available(170,get,None)
    job['steps']=[]
    assert not recovery_available(170,get,None)
    # A backup that found nothing after a spent primary must not hide
    # the failure with a green check. Duplicates after delivery remain green.
    import os
    import tempfile
    from ptd_slot import main as schedule
    with tempfile.TemporaryDirectory() as scratch:
        output=Path(scratch)/'output'
        summary=Path(scratch)/'summary'
        env={'GITHUB_EVENT_NAME':'schedule','GITHUB_REPOSITORY':'example/news',
             'GITHUB_RUN_ID':'200','GITHUB_RUN_ATTEMPT':'1',
             'GITHUB_OUTPUT':str(output),'GITHUB_STEP_SUMMARY':str(summary)}
        with patch.dict(os.environ,env), patch('ptd_slot.choose',return_value=None), patch(
                'ptd_slot.subprocess.check_output',return_value=b'{"workflow_runs":[]}'), patch('ptd_slot.print',side_effect=lambda *a,**k: print(*a,**k) if 'file' in k else None) as logs:
            with patch('ptd_slot.skipped_note',return_value=skipped_note(now, [])):
                try:
                    schedule()
                except SystemExit as exc:
                    assert exc.code==1
                else:
                    raise AssertionError("No news but backup reported success")
                assert any(str(c.args[0]).startswith('::error ') for c in logs.call_args_list)
            with patch('ptd_slot.skipped_note',return_value=skipped_note(now,['2026-12-21T08:00:00Z'])):
                schedule()
            assert output.read_text().splitlines()==['publish=false','publish=false']
    print('Scheduled window checks passed.')


if __name__=='__main__':
    if not __debug__:
        sys.exit('Checks require assertions.')
    check_slots()
    check_policy(ROOT)
    check_editions(ROOT)
