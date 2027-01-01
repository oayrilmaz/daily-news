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
from ptd_slot import choose, daily_count, UTC, dt, reviewed_article, detailed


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
        assert x['visibility']=='public' and x['edition']==data['edition'] and reviewed_article(x)
        if x['evidence']=='desk_review_v1':
            assert detailed(x) and len(x['paragraphs'])==4 and len(x['why_it_matters'])>=80
            assert 'A separate AI editor checked each section' in (root/path[1:]).read_text(encoding='utf-8')
            assert not reviewed_article({**x,'title':x['title']+' changed'})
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
    workflow=(ROOT/'.github/workflows/ptd-world-news.yml').read_text(encoding='utf-8')
    assert workflow.count('cron:')==2 and "- cron: '17 7 * * *'\n      timezone: 'America/New_York'" in workflow
    assert "- cron: '43 14 * * *'" in workflow and workflow.count('timezone:')==1
    assert 'workflow_dispatch:' in workflow and 'cancel-in-progress: false' in workflow
    assert workflow.index('ptd_delivery.mjs --new') < workflow.index('ptd_slot.py --verify-count')
    now=dt.datetime(2026,12,21,12,17,tzinfo=UTC)
    def row(n,hour,state='completed'):
        return dict(id=n,event='schedule',status=state,head_branch='main',run_attempt=1,
                    created_at=f'2026-12-21T{hour:02d}:15:00Z')
    current=row(200,12,'in_progress')
    first=row(100,8)
    for status in ('success','failure','timed_out','cancelled','skipped',None):
        for n in (0,1,3,9,10):
            assert not choose([current,{**first,'conclusion':status}],200,now,count=n)
    assert not choose([current,row(70,5)],200,now,count=0)
    assert choose([current,row(70,4)],200,now,count=0)=='primary'
    assert choose([current,row(220,12,'queued')],200,now,count=1)=='primary'
    assert choose([current,{**first,'head_branch':'test'}],200,now,count=0)=='primary'
    assert not choose([current,{**first,'event':'workflow_dispatch'}],200,now,count=0)
    # A delayed or absent morning trigger is recoverable without paying for
    # another round after a failed, interrupted or partial editorial run.
    for month in (1,7):
        clock=dt.datetime(2027,month,1,14,46,tzinfo=UTC)
        def trigger(n,hour,minute,**extra):
            return {**row(n,hour),'created_at':clock.replace(hour=hour,minute=minute).isoformat(),**extra}
        morning=trigger(100,12 if month==1 else 11,17)
        backup=trigger(200,14,43,status='in_progress')
        delayed=trigger(300,14,45,status='queued')
        assert choose([backup],200,clock,count=0)=='primary'
        assert choose([delayed,backup],200,clock,count=0)=='primary'
        assert not choose([backup,delayed],300,clock,count=0)
        for result in ('success','failure','cancelled','timed_out'):
            assert not choose([backup,{**morning,'conclusion':result}],200,clock,count=2)
        manual={**morning,'event':'workflow_dispatch','conclusion':'failure'}
        assert not choose([backup,manual],200,clock,count=0)
        assert not choose([backup,{**manual,'id':400}],200,clock,count=0)
        assert choose([backup,{**manual,'created_at':'2026-12-31T22:00:00Z'}],200,clock,count=0)=='primary'
    assert choose([current],200,now,count=9)=='primary'
    assert not choose([current],200,now,count=10)
    assert not choose([current],200,now,count=24)
    assert not choose([current,row(150,10),first],200,now,count=1)
    assert choose([current],200,now.replace(hour=16),count=1)=='primary'
    assert not choose([current],200,now.replace(day=22,hour=5),count=1)
    assert not choose([current],200,now.replace(hour=11),count=1)
    assert not choose([{**current,'run_attempt':2}],200,now,count=1,attempt=2)
    for rows in [[],[first],[current,current],[{**current,'run_attempt':2}]]:
        try:
            choose(rows,200,now,count=0)
        except ValueError:
            pass
        else:
            raise AssertionError("Ambiguous run history failed open")
    def paragraphs(*sizes):
        return [{'text':' '.join(f'word{i}-{j}' for j in range(n))} for i,n in enumerate(sizes)]
    base=dict(id="one",published_at="2026-12-21T05:00:00Z",publisher="PTD Today",
              paragraphs=paragraphs(45,45,45,45),why_it_matters='A documented consequence for residents.',
              edition="ptd_original_v1",evidence="source_review_v2",type="ai_news",visibility="public")
    assert daily_count([base,base,{**base,'id':'early','published_at':'2026-12-21T04:59:59Z'},
        {**base,'id':'future','published_at':'2026-12-21T13:00:00Z'},
        {**base,'id':'brief','type':'world_brief'},{**base,'id':'video','type':'video'},
        {**base,'id':'unverified','evidence':'desk_review_v1'},{**base,'id':'held','evidence':'not_reviewed'}],now)==1
    assert daily_count([base],now.replace(day=22,hour=4))==1
    assert daily_count([base],now.replace(day=22,hour=5))==0
    for short in [dict(paragraphs=paragraphs(50)),dict(paragraphs=paragraphs(90,90,90)),
                  dict(paragraphs=paragraphs(45,45,45,44)),dict(paragraphs=paragraphs(60,60,60,0)),
                  dict(paragraphs=None),dict(why_it_matters='  '),dict(why_it_matters=None)]:
        assert daily_count([{**base,**short}],now)==0
    assert daily_count([{**base,'paragraphs':paragraphs(40,40,40,40,40)}],now)==1
    for month,day,hour in [(3,8,5),(3,9,4),(11,1,4),(11,2,5)]:
        midnight=dt.datetime(2026,month,day,hour,tzinfo=UTC)
        stamps=[(midnight+dt.timedelta(seconds=i)).isoformat() for i in (-1,0)]
        assert daily_count([{**base,'id':t,'published_at':t} for t in stamps],midnight)==1
        run={**current,'created_at':(midnight+dt.timedelta(hours=7)).isoformat()}
        for t,expected in zip(stamps,['primary',None]):
            assert choose([run,{**first,'created_at':t}],200,midnight+dt.timedelta(hours=8),count=0)==expected

    import os
    import tempfile
    from unittest.mock import patch
    from ptd_slot import main as schedule, scheduled_history, previous_edition, held_pairs, verify_count, MORNING_LOOKBACK
    # Only accept real receipts inside a completed research step, never
    # prefixed test output, another run's jobs, expired history or raw text.
    key='e'*64
    step={'name':'Research real events and independently review source evidence','conclusion':'failure',
          'started_at':'2026-12-21T08:16:00Z','completed_at':'2026-12-21T08:18:00Z'}
    job={'id':111,'run_id':100,'run_attempt':1,'status':'completed','steps':[step]}
    def recorded(path):
        if path=='/runs/100/attempts/1/jobs':
            return json.dumps({'jobs':[job]}).encode()
        assert path=='/jobs/111/logs'
        return ('2026-12-21T08:16:00.001Z PTD held pairs v1 '+'f'*64+'\n'
                '2026-12-21T08:16:00.9853206Z ##[group]Run node scripts/ptd_verified_news.mjs\n'
                '2026-12-21T08:17:00.000Z PTD held pairs v1 '+key+','+key+'\n'
                '2026-12-21T08:15:00.000Z PTD held pairs v1 '+'b'*64+'\n'
                '2026-12-21T08:17:00.000Z # PTD held pairs v1 '+'c'*64+'\n'
                '2026-12-21T08:17:00.000Z PTD held pairs v1 '+'a'*64+'\n'
                '2026-12-21T08:17:01.000Z PTD held pairs v1 unsafe\n').encode()
    assert held_pairs('example',[current,first],200,now,request=recorded)==['a'*64,key]
    assert held_pairs('example',[{**first,'event':'workflow_dispatch'}],200,now,request=recorded)==['a'*64,key]
    # Do not treat a test error or model output as a production failure.
    def service_hint(text):
        service=[]
        def fixture(path):
            data=recorded(path)
            if not path.endswith('/logs'):
                return data
            return (b'2026-12-21T08:16:00.121Z ##[error]Drafting HTTP 429. simulated\n'+data+
                    b''.join(b'2026-12-21T08:17:06.325Z '+row+b'\n' for row in text))
        held_pairs('example',[first],200,now,request=fixture,service=service)
        return service
    assert not service_hint([b'# ##[error]Drafting HTTP 429. simulated'])
    assert service_hint([b'##[error]Drafting HTTP 429.'])==['small']
    assert service_hint([b'Drafting completed using direct evidence. Total tokens 2045.',
                         b'##[error]Source review HTTP 429.'])==['small']
    assert service_hint([b'##[error]Drafting HTTP 429.',
                         b'Drafting completed using direct evidence. Total tokens 2045.'])==['normal']
    optional={**first,'event':'workflow_dispatch'}
    del optional['run_attempt']
    assert not held_pairs('example',[optional,{**first,'created_at':'invalid'}],200,now,request=recorded)
    assert held_pairs('example',[{**first,'head_branch':'test'}],200,now,request=recorded)==[]
    assert held_pairs('example',[first],200,now+dt.timedelta(days=1),request=recorded)==[]
    assert held_pairs('example',[first],200,now+dt.timedelta(days=1),request=recorded,
                      lookback=MORNING_LOOKBACK)==['a'*64,key]
    assert not held_pairs('example',[first],200,now+dt.timedelta(hours=28),request=recorded,
                          lookback=MORNING_LOOKBACK)
    assert held_pairs('example',[first],200,now,request=lambda _:b'bad job')==[]
    job['run_id']=300
    assert held_pairs('example',[first],200,now,request=recorded)==[]
    # The previous local date, even if an earlier UTC trigger belonged to it.
    late={**base,'id':'late','published_at':'2026-12-21T04:59:59.999Z'}
    closed=[late,late,{**late,'id':'brief','type':'world_brief'},base]
    earlier=[row(70,4),{**row(80,6),'event':'workflow_dispatch'},{**row(90,7),'head_branch':'test'}]
    assert previous_edition([current,first,*earlier],100,now,closed)==(dt.date(2026,12,20),1)
    assert previous_edition([current,first],200,now,closed) is None
    assert previous_edition([{**first,'run_attempt':2}],100,now,closed) is None
    assert previous_edition([current],200,now,[])==(dt.date(2026,12,20),0)
    assert previous_edition([current],200,now,[{**late,'id':i} for i in range(12)])[1]==12
    for month,day,before,after in [(3,8,5,4),(11,1,4,5)]:
        start=dt.datetime(2026,month,day,before,tzinfo=UTC)
        end=dt.datetime(2026,month,day+1,after,tzinfo=UTC)
        stamps=[t.isoformat() for t in (start-dt.timedelta(seconds=1),start,end-dt.timedelta(seconds=1),end)]
        items=[{**base,'id':t,'published_at':t} for t in stamps]
        assert previous_edition([{**current,'created_at':end.isoformat()}],200,end,items)==(start.date(),2)
    result=json.dumps({'workflow_runs':[first,current]}).encode()
    with patch('time.sleep'), patch('ptd_slot.subprocess.check_output',
            side_effect=[b'{"workflow_runs":[]}',OSError(),result]) as get:
        assert scheduled_history('example',200)==[first,current] and get.call_count==3
    with tempfile.TemporaryDirectory() as scratch:
        path=Path(scratch)
        env={'GITHUB_EVENT_NAME':'schedule','GITHUB_REPOSITORY':'example/news',
             'GITHUB_RUN_ID':'200','GITHUB_RUN_ATTEMPT':'1','GITHUB_ENV':str(path/'env'),
             'GITHUB_OUTPUT':str(path/'output'),'GITHUB_STEP_SUMMARY':str(path/'summary')}
        with patch.dict(os.environ,env), patch('ptd_slot.scheduled_history',return_value=[first,current]), \
             patch('ptd_slot.held_pairs',return_value=[key]), \
             patch('ptd_slot.choose',side_effect=['primary',None,None]), \
             patch('ptd_slot.previous_edition',return_value=None), \
             patch('ptd_slot.daily_items',side_effect=[{i:{'category':'Sports'} for i in range(n)} for n in (1,9,10)]), \
             patch('ptd_slot.print',side_effect=lambda *a,**k: print(*a,**k) if 'file' in k else None) as logs:
            schedule()
            assert 'PTD_NEWS_PRIMARY=1' in (path/'env').read_text()
            assert re.search(r'^PTD_NEWS_SLOT=\d{4}-\d{2}-\d{2}$',(path/'env').read_text(),re.M)
            assert 'PTD_HELD_PAIRS='+key in (path/'env').read_text()
            try:
                schedule()
            except SystemExit as exc:
                assert exc.code==1
            else:
                raise AssertionError("Short edition reported success")
            assert any(str(c.args[0]).startswith('::error ') for c in logs.call_args_list)
            schedule()
            assert (path/'output').read_text().splitlines()==['publish=true','publish=false','publish=false']
            assert '9 still needed' in (path/'summary').read_text()
        # A manual dispatch can finish a partial edition even without pair history.
        manual={**env,'GITHUB_EVENT_NAME':'workflow_dispatch','GITHUB_ENV':str(path/'manual')}
        with patch.dict(os.environ,manual), patch('ptd_slot.scheduled_history',side_effect=RuntimeError()), \
             patch('ptd_slot.print',side_effect=lambda *a,**k: print(*a,**k) if 'file' in k else None), \
             patch('ptd_slot.daily_items',side_effect=[{},{i:{'category':'Health'} for i in range(10)}]):
            schedule()
            schedule()
            assert (path/'output').read_text().splitlines()[-2:]==['publish=true','publish=false']
            assert (path/'manual').read_text().startswith('PTD_NEWS_SLOT=')
            assert 'PTD_NEWS_PRIMARY' not in (path/'manual').read_text()
        # Do not declare a partial edition successful just because all its pages arrived.
        with patch.dict(os.environ,{**env,'PTD_NEWS_SLOT':'2026-12-21'}), \
             patch('ptd_slot.print',side_effect=lambda *a,**k: print(*a,**k) if 'file' in k else None) as logs:
            stories=[{**base,'id':str(n)} for n in range(10)]
            for rows,clock in [(stories[:9]+[stories[0],{**base,'paragraphs':paragraphs(60)}],now),
                               (stories,now+dt.timedelta(days=1))]:
                try:
                    verify_count(rows,clock)
                except SystemExit as exc:
                    assert exc.code
                else:
                    raise AssertionError('Incorrectly verified a short or expired edition')
            verify_count(stories,now)
            assert any(str(c.args[0]).startswith('::error ') for c in logs.call_args_list)
            assert '9/10 detailed' in (path/'summary').read_text()
            assert '10/10 detailed' in (path/'summary').read_text()
        # A short prior day raises a warning without cancelling today's work.
        with patch.dict(os.environ,env), patch('ptd_slot.scheduled_history',return_value=[current]), \
             patch('ptd_slot.choose',return_value='primary'), \
             patch('ptd_slot.previous_edition',side_effect=[(dt.date(2026,12,20),1),(dt.date(2026,12,21),10)]), \
             patch('ptd_slot.print',side_effect=lambda *a,**k: print(*a,**k) if 'file' in k else None) as logs:
            schedule()
            schedule()
            assert (path/'output').read_text().splitlines()[-2:]==['publish=true','publish=true']
            warnings=[str(c.args[0]) for c in logs.call_args_list if str(c.args[0]).startswith('::warning ')]
            assert len(warnings)==1 and '1/10' in warnings[0] and 'Shortfall of 9' in warnings[0]
            summary=(path/'summary').read_text()
            assert '2026-12-20 Eastern closed with 1/10' in summary and 'Shortfall of 9' in summary
            assert '2026-12-21 Eastern closed with 10/10' in summary
    print('Scheduled window and daily target checks passed.')


if __name__=='__main__':
    if not __debug__:
        sys.exit('Checks require assertions.')
    check_slots()
    check_policy(ROOT)
    check_editions(ROOT)
