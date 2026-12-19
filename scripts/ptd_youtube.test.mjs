// Local, no keys or network required: node --test scripts/ptd_youtube.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { MIN_VIEWS, CHANNEL_IDS, qualify, checkedLink, recentVideos, relatedVideo, recheckDraft } from './ptd_youtube.mjs';

const first = 'UCiMPkzrVSCEDm3TatvdVylw', second = 'UCVkvBnRm7TfaLDiuG9_mm7Q';
const fake = 'UC0000000000000000000000';
const title = 'Power grid connection and transmission planning';
const yesterday = new Date(Date.now()-86400000).toISOString();
const makeId = i => 'vid' + String(i).padStart(8,'0');
function video(i = 1, count = '1000', channel = first) {
  return {
    id:makeId(i), statistics:{viewCount:count},
    snippet:{title:title + ' ' + i, channelId:channel, channelTitle:channel===second?'Hitachi Energy':'International Energy Agency',
      description:'Substation interconnection capacity', liveBroadcastContent:'none', publishedAt:yesterday},
    status:{embeddable:true, privacyStatus:'public', uploadStatus:'processed'}
  };
}
function api(rows, hits = rows) {
  const calls = [];
  const request = async (url,init) => {
    const u = new URL(url);
    calls.push({u,init});
    const method = u.pathname.split('/').pop();
    const items = method === 'search' ? hits.map(x=>({id:{videoId:x.id},snippet:{channelId:x.snippet.channelId}})) :
      method === 'videos' ? rows : [];
    return {ok:true,json:async()=>({items})};
  };
  return {key:'offline-only',request,calls};
}

test('Per-video threshold is inclusive and strictly validated',()=>{
  assert.equal(MIN_VIEWS,1000);
  for(const count of ['0','999','',null,1000,'1000.0','1,000','1K','1000 views','-1267','1e8',' 1000','18446744073709551616']){
    assert.equal(qualify(video(1,count)),null);
  }
  for(const count of ['1000','1001','3500000000']) {
    const got = qualify(video(1,count));
    assert.equal(got.min_views_met,1000);
    assert.equal(got.published_at,yesterday);
    assert.ok(checkedLink(got));
    assert.equal(got.url,'https://www.youtube.com/watch?v='+makeId(1));
  }
  const row = video();
  row.statistics = {subscriberCount:'3000000'};
  assert.equal(qualify(row),null);
  delete row.statistics;
  assert.equal(qualify(row),null);
});

test('Pinned publisher identity is independent of popularity or a lookalike name',()=>{
  assert.ok(CHANNEL_IDS.includes(first) && CHANNEL_IDS.includes(second));
  assert.equal(qualify(video(1,'90000000',fake)),null);
  const row = video();
  for (const name of ['', 'International Energy Agency Fan', 'Other Publisher']) {
    row.snippet.channelTitle = name;
    assert.equal(qualify(row),null);
  }
  assert.equal(qualify(null),null);
  assert.equal(qualify({}),null);
});

test('Reject private, unlisted, unprocessed, unavailable, live, missing and future items',()=>{
  for (const [field,value] of [['privacyStatus','private'],['privacyStatus','unlisted'],
    ['uploadStatus','uploaded'],['uploadStatus','deleted'],['embeddable',false],['embeddable',undefined]]) {
    const row = video();
    row.status[field] = value;
    assert.equal(qualify(row),null);
  }
  for (const [field,value] of [['liveBroadcastContent','live'],['liveBroadcastContent','upcoming'],
    ['publishedAt','bad'],['publishedAt','2026-02-31T10:10:00Z'],['publishedAt',new Date(Date.now()+60000).toISOString()],['title','  '],['channelId',undefined]]) {
    const row = video();
    row.snippet[field] = value;
    assert.equal(qualify(row),null);
  }
  assert.equal(qualify({...video(),id:'../not/a/id'}),null);
  const now = Date.parse(yesterday) + 7*86400000;
  assert.ok(qualify(video(),now,168));
  assert.equal(qualify(video(),now+1,168),null);
});

test('Related videos recheck search hits, preserve matching and reject unsolicited or reused IDs',async()=>{
  const rows = [video(1,'999'), video(2,'10000000',fake), video(3,'1500',second), video(4), video(5), video(6)];
  const mock = api(rows,[video(1),rows[1], video(3), video(4), video(5)]);
  const link = await relatedVideo('substation',()=>0.8,.4,new Set([makeId(5)]),mock);
  assert.equal(link.video_id,makeId(4));
  assert.ok(checkedLink(link));
  assert.equal(mock.calls.length,2);
  assert.equal(mock.calls[1].u.searchParams.get('id'),[1,3,4].map(makeId).join(','));
  assert.match(mock.calls[1].u.searchParams.get('part'),/statistics/);
  for (const {u,init} of mock.calls) {
    assert.equal(u.origin,'https://www.googleapis.com');
    assert.equal(u.href.includes(mock.key),false);
    assert.equal(init.headers['X-Goog-Api-Key'],mock.key);
    assert.equal(init.redirect,'error');
  }
  assert.equal(await relatedVideo('substation',()=>0.1,.55,new Set(),mock),null);
  assert.equal(await relatedVideo('substation',()=>1,.25,new Set(),api([], [video()])),null);
});

test('Manual editorial drafts cannot reuse old decisions, spoof URLs or change the reviewed title',async()=>{
  const draft = await relatedVideo('grid',()=>1,.25,new Set(),api([video()]));
  assert.ok(await recheckDraft(draft,api([video()])));
  assert.equal(await recheckDraft(draft,api([video(1,'999')])),null);
  assert.equal(await recheckDraft(draft,api([video(1,'40000',fake)])),null);
  assert.equal(await recheckDraft({...draft,title:'A different title'},api([video()])),null);
  assert.equal(await recheckDraft({...draft,url:'https://example.org/'},api([video()])),null);
  assert.equal(checkedLink({...draft,min_views_met:999}),false);
  assert.equal(checkedLink({...draft,verified_at:yesterday}),false);
  assert.equal(checkedLink({...draft,url:'https://example.org/'}),false);
  assert.equal(checkedLink(null),false);
});

test('Outages, quota limits, malformed responses and missing keys fail closed, with no secret logged',async()=>{
  const saved = console.warn;
  let output = '';
  try {
    console.warn = m => {output += m;};
    const key = 'private-test-value';
    for (const bad of [async()=>{throw Error(key);},async()=>({ok:false,status:403}),
      async()=>({ok:true,json:async()=>({error:'quota',items:[video()]})}), async()=>({ok:true,json:async()=>null})]) {
      assert.deepEqual(await recentVideos(168,[makeId(1)],{key,request:bad}),[]);
      assert.equal(await relatedVideo('query',()=>1,.25,new Set(),{key,request:bad}),null);
    }
    let calls = 0;
    assert.deepEqual(await recentVideos(168,[makeId(1)],{key:'',request:async()=>{calls++}}),[]);
    assert.equal(calls,0);
    assert.ok(output.includes('YOUTUBE_API_KEY'));
    assert.ok(!output.includes(key));
  } finally { console.warn = saved; }
});

test('Large candidate sets are deduplicated, batched, and actually rechecked',async t=>{
  t.mock.method(console,'warn',()=>{});
  const calls = [];
  const request = async url => {
    const u = new URL(url);
    const ids = u.searchParams.get('id').split(',');
    if (u.pathname.endsWith('/channels')) return Response.json({items:[]});
    calls.push(ids.length);
    return Response.json({items:ids.map(id=>video(Number(id.slice(3))))});
  };
  const ids = Array.from({length:67},(_,i)=>makeId(i));
  const rows = await recentVideos(168,[...ids,...ids.slice(0,10),'invalid'],{key:'mock',request});
  assert.deepEqual(calls,[50,17]);
  assert.equal(rows.length,67);
});

test('Home and Media outputs, short links, prior data and AI calls all obey the same policy',t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ptd-video-'));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const write = (name,value) => fs.writeFileSync(path.join(dir,name),value);
  const read = name => fs.readFileSync(path.join(dir,name),'utf8');
  const json = name => JSON.parse(read(name));
  for(const x of ['scripts','articles','data','node_modules/openai']) fs.mkdirSync(path.join(dir,x),{recursive:true});
  for (const f of ['build.mjs','generate_media.js','ptd_youtube.mjs']) {
    fs.copyFileSync(new URL(f,import.meta.url),path.join(dir,'scripts',f));
  }
  write('package.json','{"type":"module"}');
  write('node_modules/openai/package.json','{"type":"module","main":"index.js"}');
  write('node_modules/openai/index.js', `
    import fs from 'node:fs';
    export default class OpenAI {
      responses = { create: async ({input}) => {
        fs.appendFileSync('ai.log',input[1].content+'\\n');
        return {output_text:JSON.stringify({summary:'Mock AI summary',allow:true})};
      } };
    }
  `);
  const rows = [video(1,'999'),video(2),video(3,'999999',fake),video(4,'3500'),video(5),video(6,'9200',second),video(7),video(8)];
  rows[6].snippet.publishedAt = new Date(Date.now()-10*86400000).toISOString();
  rows[7].status.privacyStatus = 'private';
  rows[1].snippet.title += ' </script><script>bad()';
  write('fixture.json',JSON.stringify(rows));
  write('data/media.json',JSON.stringify({items:[{id:makeId(3),channel_id:first,min_views_met:1000}]}));
  write('mock.mjs', `
    import fs from 'node:fs';
    const rows=JSON.parse(fs.readFileSync('fixture.json'));
    globalThis.fetch=async (url,opts)=>{
      const u=new URL(url);
      if(u.hostname==='feeds.example.org')return new Response('<rss><channel><item><title>News</title><link>https://example.org/story</link></item><item><title>Bypass</title><link>https://youtu.be/${makeId(1)}</link></item></channel></rss>');
      if (u.hostname!=='www.googleapis.com' || opts.headers['X-Goog-Api-Key']!=='test-only')throw Error('Unapproved HTTP call');
      if (u.pathname.endsWith('/channels'))return Response.json({items:[rows[1],rows[5]].map(x=>({id:x.snippet.channelId,snippet:{title:x.snippet.channelTitle},contentDetails:{relatedPlaylists:{uploads:'UU'+x.snippet.channelId.slice(2)}}}))});
      if (u.pathname.endsWith('/playlistItems')) {
        const id='UC'+u.searchParams.get('playlistId').slice(2);
        return Response.json({items:rows.filter(x=>x.snippet.channelId===id).map(x=>({contentDetails:{videoId:x.id}}))});
      }
      if (u.pathname.endsWith('/videos'))return Response.json({items:rows.filter(x=>u.searchParams.get('id').split(',').includes(x.id))});
      throw Error('Unexpected call');
    };
  `);
  function run(name,key='test-only') {
    const p = spawnSync(process.execPath,['--import','./mock.mjs','scripts/'+name],{
      cwd:dir,encoding:'utf8',timeout:20000,
      env:{PATH:process.env.PATH,FEEDS:'https://feeds.example.org/',YOUTUBE_API_KEY:key,OPENAI_API_KEY:'offline',
        MEDIA_LOOKBACK_HOURS:'168',MEDIA_MAX_PER_CHANNEL:'2',MEDIA_MIN_MATCH_SCORE:'1',MEDIA_CHANNELS:fake,YT_CHANNELS:fake}
    });
    assert.equal(p.status,0,p.stdout+p.stderr);
    assert.ok(!p.stdout.includes('test-only') && !p.stderr.includes('test-only'));
  }
  run('build.mjs');
  run('generate_media.js');
  for(const feed of [json('data/news.json'), json('data/7d.json').items, Object.values(json('data/shortlinks.json'))]) {
    const clips=feed.filter(v=>v.type==='video');
    assert.equal(feed.length,5);
    assert.deepEqual(clips.map(x=>x.videoId).sort(),[2,4,5,6].map(makeId));
    assert.ok(clips.every(x=>checkedLink(x)));
    assert.ok(clips.every(x=>x.image.endsWith('/assets/ptd-share-v3.png')));
  }
  const media=json('data/media.json').items;
  assert.deepEqual(media.map(v=>v.id).sort(), [2,4,6].map(makeId));
  assert.ok(media.every(v=>checkedLink(v) && v.published_at===yesterday));
  assert.equal(read('ai.log').split('Title: ').length-1,3);
  assert.ok(!read('ai.log').includes(title+' 1'));
  assert.ok(!read('ai.log').includes(title+' 3'));
  assert.equal(fs.readdirSync(path.join(dir,'media')).length,3);
  const page=read('media/'+makeId(2)+'.html');
  assert.ok(!page.includes('</script><script>bad()'));
  assert.ok(page.includes('ptd-share-v3.png') && page.includes(makeId(2)));
  const oldLog = read('ai.log');
  run('build.mjs','');
  run('generate_media.js','');
  assert.equal(read('ai.log'),oldLog);
  assert.equal(json('data/news.json').length,1);
  assert.deepEqual(json('data/media.json').items,[]);
  assert.ok(fs.existsSync(path.join(dir,'media',makeId(2)+'.html')));
});
