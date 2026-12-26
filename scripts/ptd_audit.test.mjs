import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {audit} from './ptd_audit.mjs';
import {page as article,generate} from './ptd_verified_news.mjs';
import {page as video,run as refresh,select} from './ptd_global_videos.mjs';

function example(t){
 const root=mkdtempSync(join(tmpdir(),'ptd-audit-test-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 for (const d of ['data','ai-news','media']) mkdirSync(join(root,d));
 const put=(file,v)=>writeFileSync(join(root,file),typeof v==='string'?v:JSON.stringify(v));
 const now=Date.now(),time=new Date(now).toISOString();
 const n={id:'a'.repeat(24),title:'A new library opens in the centre of Lyon',summary:'The library has a new public reading room and a space where students can meet for research.',
    event_date:time.slice(0,10),place:'Lyon, France',category:'Education',countries:['FR'],published_at:time,why_it_matters:'',
    publisher:'PTD Today',type:'ai_news',visibility:'public',evidence:'source_review_v2',edition:'ptd_original_v1'};
 n.share='/ai-news/'+n.id+'.html';n.paragraphs=[{text:n.summary}];
 const [v]=select([{id:'1234567890x',title:'US inflation figures released',channel:'BBC News',channel_id:'UC16niRr50-MSBwiO3YDb3RA',group:'news',url:'https://www.youtube.com/watch?v=1234567890x',published_at:time,verified_at:time,min_views_met:1000}],now);
 const news={version:1,public_only:true,edition:n.edition,items:[n]};
 const videos={version:1,public_only:true,items:[v]};
 put('data/ptd-ai-news.json',news);put('data/ptd-videos.json',videos);
 put(n.share.slice(1),article(n));put(v.share.slice(1),video(v));
 put('sitemap-ptd-news.xml','<urlset><url><loc>https://ptdtoday.com'+n.share+'</loc></url></urlset>');
 return {root,now,n,v,news,videos,put};
}
test('both feeds are required, and stale editions cannot launch',t=>{
 const {root,now,news,videos,put,v}=example(t);
 assert.deepEqual(audit(root,'preview',now),{articles:1,videos:1});
 assert.deepEqual(v.countries,['US']);
 assert.throws(()=>audit(root,'launch',now+86400000));
 assert.doesNotThrow(()=>audit(root,'ongoing',now+86400000));
 put('data/ptd-videos.json',{...videos,items:[]});
 assert.throws(()=>audit(root),/No approved videos/);
 put('data/ptd-videos.json',videos);put('data/ptd-ai-news.json',{...news,items:[]});
 assert.throws(()=>audit(root),/No approved ai-news/);
});
test('reject modified pages, unlisted pages, incorrect sitemap and legacy credits',t=>{
 const {root,n,v,put,news}=example(t);
 put(n.share.slice(1),'other');assert.throws(()=>audit(root),/Article/);
 put(n.share.slice(1),article(n));
 put(v.share.slice(1),'other');assert.throws(()=>audit(root),/Video/);
 put(v.share.slice(1),video(v));
 put('media/old.html','other');assert.throws(()=>audit(root),/Unlisted/);
 rmSync(join(root,'media/old.html'));
 put('sitemap-ptd-news.xml','<urlset/>');assert.throws(()=>audit(root),/Sitemap/);
 n.title='According to another publisher';put('data/ptd-ai-news.json',news);assert.throws(()=>audit(root),/news/);
});
test('zero usable sources and a YouTube interruption preserve both previous feeds and their pages',async t=>{
 const {root,n,v}=example(t);
 const saved=()=>['data/ptd-videos.json','data/ptd-ai-news.json','sitemap-ptd-news.xml',n.share.slice(1),v.share.slice(1)].map(f=>readFileSync(join(root,f),'utf8'));
 const before=saved();
 let calls=0;
 await assert.rejects(generate(root,Date.now(),()=>{calls++},()=>({pages:[],pairs:[],sites:[],checked:0})),/No usable pair/);
 assert.equal(calls,0);
 const savedKey=process.env.YOUTUBE_API_KEY;
 t.after(()=>{if(savedKey===undefined)delete process.env.YOUTUBE_API_KEY;else process.env.YOUTUBE_API_KEY=savedKey;});
 process.env.YOUTUBE_API_KEY='offline-placeholder';
 t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
 await assert.rejects(refresh(root),/Incomplete YouTube/);
 assert.deepEqual(saved(),before);audit(root);
});

import {verifyDelivery,addedStories,confirm} from './ptd_delivery.mjs';

test('a successful commit requires new unmodified records and every new article to be publicly readable',async t=>{
  const {news,n}=example(t);
  n.published_at='2026-12-24T17:00:00.000Z';
  const later={...n,id:'c'.repeat(24),share:'/ai-news/'+'c'.repeat(24)+'.html',published_at:'2026-12-25T00:20:00.000Z'};
  const feed={...news,items:[later,n]};
  assert.deepEqual(addedStories(news,feed),[later]);
  assert.throws(()=>addedStories(news,news));
  assert.throws(()=>addedStories(news,{...feed,items:[later,{...n,title:'Overwritten'}]}));
  const read=async path=>path==='/data/ptd-ai-news.json'?JSON.stringify(feed):article(path===later.share?later:n);
  const check=await verifyDelivery([later,n],{read,now:Date.parse('2026-12-25T19:00:00Z')});
  assert.equal(check.verified,2);
  const onlyLater=async path=>path==='/data/ptd-ai-news.json'?JSON.stringify({...news,items:[later]}):article(later);
  const local=at=>verifyDelivery([later],{read:onlyLater,now:Date.parse(at)});
  assert.equal((await local('2026-12-25T04:59:59Z')).today,1);
  assert.equal((await local('2026-12-25T05:00:00Z')).today,0);
  for(const bad of [()=>'OK',()=>article(n),()=>article(later).replace(later.title+'<','Other<')]){
    await assert.rejects(verifyDelivery([later,n],{read:path=>path===later.share?bad():read(path),now:Date.parse('2026-12-25T19:00:00Z')}),/article does not match/);
  }
  await assert.rejects(verifyDelivery([later],{read:()=>JSON.stringify(news)}));
  await assert.rejects(verifyDelivery([],{read}));
});

test('stale public responses permit bounded read-only retries without treating an old page as new',async t=>{
  const {news,n}=example(t);
  const waits=[];
  let attempts=0;
  const result=await confirm([n],{wait:ms=>waits.push(ms),delays:[0,10,20],read:path=>{
    if(path===n.share)return article(n);
    if(++attempts<3)return 'Unavailable';
    return JSON.stringify(news);
  }});
  assert.equal(result.verified,1);
  assert.deepEqual(waits,[10,20]);
  await assert.rejects(confirm([n],{read:()=>'<private>',delays:[0]}),
    e=>/Public confirmation failed/.test(e.message)&&!e.message.includes('private'));
});

test('every same-day row must be approved locally and every corresponding page must work',async t=>{
  const {news,n,now}=example(t);
  const items=Array.from({length:12},(_,i)=>{
    const id=i.toString(16).padStart(24,'0');
    const summary='The community centre in district '+i+' opened a public reading room.';
    return {...n,id,share:'/ai-news/'+id+'.html',title:'District '+i+' opens a new reading room',
      summary,paragraphs:[{text:summary}]};
  });
  const paths=new Set();
  const read=path=>{
    if(path==='/data/ptd-ai-news.json')return JSON.stringify({...news,items});
    paths.add(path);
    return article(items.find(x=>x.share===path));
  };
  await assert.rejects(verifyDelivery(items.slice(0,1),{read,now}),/Unexpected article/);
  await assert.rejects(verifyDelivery([...items,items[0]],{read,now}),/Invalid expected/);
  await assert.rejects(verifyDelivery(items.map((x,i)=>i===8?{...x,title:'Different local title'}:x),{read,now}),/missing/);
  await assert.rejects(verifyDelivery(items,{read:path=>path===items[11].share?'':read(path),now}),/article does not match/);
  paths.clear();
  const result=await verifyDelivery(items,{read,now});
  assert.equal(result.today,12);assert.equal(result.remaining,0);
  assert.equal(result.verified,12);assert.equal(paths.size,12);
});

test('a malformed historical record that prevents timeline loading also fails delivery',async t=>{
  const {news,n,now}=example(t);
  const id='b'.repeat(24);
  const old={...n,id,share:'/ai-news/'+id+'.html',published_at:new Date(now-86400000).toISOString()};
  for(const change of [{category:'Invalid category'},{countries:['ZZ']},{title:'  '},
    {summary:'',paragraphs:[{text:''}]},{paragraphs:[...n.paragraphs,{text:'  '}]},
    {published_at:new Date(now+301000).toISOString()},{published_at:'2026-99-99T18:00:00Z'}]){
    const feed={...news,items:[n,{...old,...change}]};
    await assert.rejects(verifyDelivery([n],{now,read:path=>path===n.share?article(n):JSON.stringify(feed)}),/Invalid live feed/);
  }
});

import {outsideCredit} from './ptd_original.mjs';
test('ordinary subject words are distinct from outlet names and external credits',()=>{
  for(const [publisher,prose,credit] of [
    ['goal.com','A late goal won the match.','GOAL covered the fixture.'],
    ['finance.yahoo.com','Finance ministers gathered in London.','Yahoo Finance covered the meeting.'],
    ['news.mongabay.com','A new section of forest received protection.','Mongabay covered the vote.'],
    ['cricket.com.au','The cricket series concluded on Saturday.','Cricket.com.au covered the final.'],
    ['phys.org','Physicists announced the discovery.','Phys.org covered the results.'],
    ['standard.co.uk','New air quality standards were adopted.','London Standard covered the vote.']
  ]){
    const sources=[{publisher,kind:'reporting'}];
    assert.equal(outsideCredit([prose],sources),false,publisher);
    assert.equal(outsideCredit([credit],sources),true,publisher);
    assert.equal(outsideCredit(['According to a new report, '+prose],sources),true,publisher);
  }
});
