import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createHash} from 'node:crypto';
import {readBriefing} from './ptd_briefing.mjs';
import {page} from './ptd_verified_news.mjs';
import '../assets/ptd-catalog.js';
import '../assets/ptd-world.js';
import './ptd_reader.test.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const allRows=readBriefing(root);
const rows=allRows.filter(x=>x.edition==='ptd_world_20261221');
const todayRows=allRows.filter(x=>x.edition==='ptd_world_20261222');
const dec23=allRows.filter(x=>x.edition==='ptd_world_20261223');
const W=globalThis.PTDWorld;
const now=Date.parse('2026-12-21T19:55:00Z');
const regions=lst=>new Set(lst.map(x=>globalThis.PTDCatalog.byCode.get(x.countries[0]).regions[0]));
test('refresh registry exactly matches the release pins and runs on timeline updates',()=>{
  assert.deepEqual(JSON.parse(readFileSync(root+'data/ptd-world-index.json','utf8')),W.editions);
  assert.match(readFileSync(root+'assets/ptd-timeline.js','utf8'),/W\.read\(true,checkedAt,ready\)/);
});
test('an already open tab loads the next real edition without replacing pins or trusting a missing or modified file',async()=>{
  const [latest,...previous]=W.editions, at=Date.parse(latest.asOf)+1000;
  const item=allRows.find(v=>v.edition===latest.issue);
  const earlier=allRows.filter(v=>v.edition!==latest.issue);
  const raw=readFileSync(root+'data/'+latest.file,'utf8').replace(/\r\n/g,'\n');
  // Serve the current public data to an instance with the preceding release's pins.
  const src=readFileSync(root+'assets/ptd-world.js','utf8')
    .replace('].map(Object.freeze));','].slice(1).map(Object.freeze));');
  const requests=[];
  let registry=W.editions,body=raw;
  const ctx={PTDCatalog:globalThis.PTDCatalog,AbortSignal,crypto:globalThis.crypto,TextEncoder,
    fetch:async (path,init)=>{
      requests.push([path,init]);
      if(path==='/data/ptd-world-index.json')
        return registry?Response.json(registry):new Response('',{status:503});
      return new Response(path==='/data/'+latest.file?body:readFileSync(root+path,'utf8'));
    }};
  runInNewContext(src,ctx);
  const R=ctx.PTDWorld;
  assert.equal(R.editions.length,previous.length);
  const ids=rows=>Array.from(rows,x=>x.id);
  const refresh=async(time=at)=>ids(await R.read(true,time,true));
  assert.deepEqual(ids(await R.read(true,at)),ids(earlier));
  assert(!requests.some(([p])=>p==='/data/ptd-world-index.json'));
  assert.deepEqual(await refresh(at-2000),ids(earlier));
  for(registry of [null,[],[latest],[latest,latest,...previous],
    [{...latest,file:'../different.json'},...previous],
    [{...latest,asOf:'unverified'},...previous],
    [latest,{...previous[0],checksum:'a'.repeat(64)},...previous.slice(1)]]){
    assert.deepEqual(await refresh(),ids(earlier));
    assert(!R.isBrief(item));
  }
  assert(!requests.some(([p])=>p.includes('..')||p==='/data/'+latest.file));
  registry=W.editions;
  body=raw+' ';
  assert.deepEqual(await refresh(),ids(earlier));
  assert(!R.isBrief(item));
  body=raw.replace('"world_brief"','"ai_news"');
  registry=[{...latest,checksum:createHash('sha256').update(body).digest('hex')},...previous];
  assert.deepEqual(await refresh(),ids(earlier));
  assert(!R.isBrief(item));
  registry=W.editions;body=raw;
  assert.deepEqual(await refresh(),ids(allRows));
  assert(R.isBrief(item));
  assert.equal(R.time(item),Date.parse(latest.asOf));
  for(registry of [null,previous,W.editions])assert.deepEqual(await refresh(),ids(allRows));
  assert(requests.every(([p,i])=>/^\/data\/ptd-world-[\w-]+\.json$/.test(p)&&
    i.credentials==='omit'&&i.referrerPolicy==='no-referrer'&&i.cache==='no-store'&&i.redirect==='error'));
});
test('Desk articles have separate labels, event dates, links and no automated approval claim',()=>{
  assert.equal(rows.length,12);
  assert.equal(regions(rows).size,7);
  assert.equal(todayRows.length,12);
  assert.equal(regions(todayRows).size,7);
  assert.equal(dec23.length,12);
  assert.equal(new Set(dec23.flatMap(row=>row.paragraphs.map(p=>p.text))).size,24);
  assert.equal(new Set(allRows.map(x=>x.share)).size,48);
  for(const row of allRows){
    assert.equal(readFileSync(root+row.share,'utf8').replace(/\r\n/g,'\n'),page(row));
    assert.equal(row.evidence,undefined);
    assert.equal(row.published_at,undefined);
    assert.ok(row.event_date<=row.as_of.slice(0,10));
    assert.doesNotMatch(page(row),/by automated review/);
    assert.throws(()=>page({...row,title:'unreviewed edit'}));
  }
});
test('country views keep original publication days and separate domestic, international and archived entries',()=>{
  const {countries,countryEdition,countryGroup,countryCounts}=globalThis.PTDCatalog;
  const map=item=>({item,countries:item.countries,day:item.as_of.slice(0,10),timestamp:W.time(item)});
  const today='2026-12-22',list=[...todayRows,...rows].map(map);
  const previous=list.map(row=>row.item.id);
  const us=countryEdition(list,'US');
  assert.deepEqual(us.filter(row=>row.day===today).map(countryGroup),['focus','focus','international','international']);
  assert.equal(us[0].item.category,'Science & space');
  assert.equal(us[1].item.category,'Sports');
  assert.equal(us[4].day,'2026-12-21');
  assert.deepEqual(countryCounts(list,today).get('US'),{focus:2,international:2,archive:0});
  assert.deepEqual(countryCounts(list,today).get('BE'),{focus:0,international:2,archive:0});
  assert.equal(countryCounts(list,today).has('IN'),false);
  assert.deepEqual(countryEdition(list,'IN').map(x=>x.day),['2026-12-21']);
  assert.equal(countryEdition(list,'ZZ').length,0);
  assert.equal(countries.length,250);
  for(const {code} of countries){
    const result=countryEdition(list,code);
    assert.equal(result.length,list.filter(x=>x.countries.includes(code)).length);
    assert(result.every((x,i)=>i===0||x.day<=result[i-1].day));
  }
  assert.deepEqual(list.map(row=>row.item.id),previous);
  const old={...us[0],item:{archived:true}};
  assert.equal(countryGroup(old),'archive');
  assert.deepEqual(countryEdition([old,us[2],us[0]],'US'),[us[0],us[2],old]);
  assert.deepEqual(countryCounts([old],today).get('US'),{focus:0,international:0,archive:1});
});
test('First ten results represent all seven regions and roll off after a day',()=>{
  assert.equal(W.top(rows,now).length,10);
  assert.equal(regions(W.top(rows,now)).size,7);
  assert.equal(W.top(rows,now+86400000).length,0);
  assert.equal(W.top(rows,now-86400000).length,0);
  assert.equal(W.merge([],rows).length,12);
});
test('Automated articles win over repeated coverage and different events still appear',()=>{
  const same={...rows[0],type:'ai_news',published_at:rows[0].as_of,share:'/ai-news/'+('f'.repeat(24))+'.html'};
  assert.equal(W.merge([same],rows).length,12);
  assert.equal(W.merge([same],rows)[0],same);
  assert.equal(W.merge([{...same,title:'Netanyahu supporters clash with police at Tel Aviv protest'}],rows).length,13);
  assert.equal(W.merge([],rows.concat(rows)).length,12);
});
test('new and previous editions retain their publication times and survive an unavailable sibling',async t=>{
  const at=Date.parse('2026-12-22T14:40:00Z');
  let invalid='',offline='';
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(options.credentials,'omit');
    if(url===offline)return new Response('unavailable',{status:503});
    const raw=readFileSync(root+url,'utf8');
    return new Response(url===invalid?raw+' ':raw);
  });
  const combined=await W.read(true,at);
  assert.deepEqual(combined,[...todayRows,...rows]);
  assert.equal(W.merge([],combined).length,24);
  assert.equal(combined.filter(x=>W.time(x)===Date.parse(todayRows[0].as_of)).length,12);
  assert.equal(todayRows.filter(x=>x.event_date==='2026-12-21').length,6);
  assert.deepEqual(W.top(combined,at),W.top(todayRows,at));
  assert.equal(regions(W.top(combined,at)).size,7);
  assert(!W.isBrief({...rows[0],as_of:todayRows[0].as_of}));
  invalid='/data/ptd-world-20261222.json';
  assert.deepEqual(await W.read(true,at),rows);
  offline='/data/ptd-world-briefs.json';
  await assert.rejects(W.read(true,at),/Unexpected briefing/);
  invalid='';
  assert.deepEqual(await W.read(true,at),todayRows);
  for(const file of ['index.html','cosmos-next.html'])
    assert.match(readFileSync(root+file,'utf8'),/ptd-world\.js\?v=9/);
});

test('December 23 briefing keeps the reviewed articles and both older editions accessible',async t=>{
  const at=Date.parse(dec23[0].as_of)+60000;
  const news=JSON.parse(readFileSync(root+'/data/ptd-ai-news.json','utf8')).items.filter(n=>W.time(n)<=at);
  t.mock.method(globalThis,'fetch',async path=>new Response(readFileSync(root+path,'utf8')));
  const briefs=await W.read(true,at);
  assert.deepEqual(briefs,[...dec23,...todayRows,...rows]);
  const mix=W.merge(news,briefs);
  assert.ok(news.every(n=>mix.includes(n)));
  assert.ok(dec23.every(n=>mix.some(article=>n.share===article.share)));
  const counts=Object.fromEntries(['2026-12-21','2026-12-22','2026-12-23'].map(day=>
    [day,mix.filter(n=>W.isBrief(n)&&n.as_of.startsWith(day)).length]));
  assert.deepEqual(Object.values(counts),[12,12,12]);
  assert.equal(dec23.filter(n=>n.event_date==='2026-12-23').length,4);
});

test('Digest prompts stay local, named places, other dates and private questions stay with Ask',()=>{
  for(const q of ["please share today's global developments.",'I need to see the global top news please!', 'Today’s headlines', 'What is happening around the world today?', 'World news', 'Top global stories'])
    assert.ok(W.globalRequest(q),q);
  for(const q of ['What is the world?', 'What are the latest developments in Ghana?', 'My top stories', 'Top news 2013', 'What does this news mean for me?', 'What did I ask last night?', 'today','世界 world news','US news today'])
    assert.ok(!W.globalRequest(q),q);
});
test('Only fixed public URLs are requested and a modified special edition fails closed',async t=>{
  const raw=readFileSync(root+'/data/ptd-world-briefs.json','utf8');
  let body=raw;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'/data/ptd-world-briefs.json');
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.body,undefined);
    return new Response(body);
  });
  assert.deepEqual(await W.read(true,now),rows);
  body=raw.replace(rows[0].title,'Unreviewed');
  await assert.rejects(W.read(true,now),/Unexpected briefing/);
});

test('General global digest wording routes locally while qualified requests remain private',()=>{
  for(const q of [
    "provide today's global developments", "Provide today’s global developments.",
    "Could you provide me with today's global developments, please?",
    "Please summarize today's world news", "List today's key developments around the globe",
    "Tell me what’s going on worldwide", "What are today's top 10 global headlines?",
    'Show the top five international stories', 'Give me a world update',
    "What’s new in the world today?", 'Global developments in the last 24 hours',
    'PROVIDE   TODAY’S\nGLOBAL DEVELOPMENTS!', 'Please share today’s global developments'
  ]) assert.equal(W.globalRequest(q),true,q);
  for(const q of [
    "Provide today's global developments in Turkey", "Today's global news about energy",
    'US news today', "What are today's world news stories on me?",
    'What are the latest global developments for my company?', 'World headlines yesterday',
    'Give me global news for December 10', 'Top 2024 world news', "What's the time in the world?",
    'Show my saved world news', 'AI news today', 'What is global warming?',
    'Update me now', 'Provide a private update', 'Top stories from 2013', 'Today', 'world', '', null
  ]) assert.equal(W.globalRequest(q),false,String(q));
});

// Exercise the real capture handler. A positive text match alone does not prove
// the private submit handler was stopped or that the public cards appeared.
function askFixture(t,question,publicFeed) {
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.isConnected=true;this.handlers={};this.textContent='';}
    append(...children){this.children.push(...children);}
    replaceChildren(...children){this.children=children;}
    contains(){return false;}
    setAttribute(){}
    removeAttribute(){}
    addEventListener(name,handler,capture){this.handlers[name]={handler,capture};}
  }
  const input=new Element('textarea'),button=new Element('button'),status=new Element('div');
  button.textContent='Explore & save privately';
  const privacy=new Element('p');privacy.textContent='Private';
  status.parentElement={querySelector:()=>privacy};
  let box,shortcut;
  status.before=node=>{shortcut=node;};status.after=node=>{box=node;};
  const original=globalThis.document;
  globalThis.document={createElement:tag=>new Element(tag),activeElement:null};
  t.after(()=>{if(original===undefined)delete globalThis.document;else globalThis.document=original;});
  const urls=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    urls.push([url,options.method,options.body,options.credentials,options.referrerPolicy]);
    return publicFeed(url);
  });
  input.value=question;
  const view=W.attach({input,button,status});
  return {input,button,privacy,status,box,shortcut,view,urls,
    send(){
      let prevented=false,stopped=false;
      const {handler,capture}=button.handlers.click;
      assert.equal(capture,true);
      handler({preventDefault(){prevented=true;},stopImmediatePropagation(){stopped=true;}});
      return {prevented,stopped};
    },
    edit(value){input.value=value;input.handlers.input.handler();},
    cards(){return box.children[1]?.children||[];}
  };
}
const publicBriefs=()=>new Response(readFileSync(root+'/data/ptd-world-briefs.json','utf8'));
async function eventually(check){
  for(let i=0;i<150;i++){
    if(check())return;
    await new Promise(r=>setTimeout(r,5));
  }
  assert.fail('The public news reader did not finish');
}
test('The exact request stops private submission, reads two fixed feeds and survives a stalled feed',async t=>{
  const question="provide today's global developments";
  t.mock.method(Date,'now',()=>now);
  let finish;
  const delayed=new Promise(r=>{finish=r;});
  const f=askFixture(t,question,url=>url.includes('world-briefs')?publicBriefs():delayed);
  assert.equal(f.button.textContent,'Show global news');
  assert.match(f.privacy.textContent,/does not send or save/);
  assert.deepEqual(f.send(),{prevented:true,stopped:true});
  await eventually(()=>f.cards().length===10);
  assert.deepEqual(f.urls,['/data/ptd-ai-news.json','/data/ptd-world-briefs.json'].map(url=>[url,undefined,undefined,'omit','no-referrer']));
  assert.equal(f.input.value,question);
  assert.equal(f.cards()[0].children[0].textContent,rows[0].title);
  f.edit("Provide today's global developments in Ghana");
  assert.equal(f.button.textContent,'Explore & save privately');
  assert.equal(f.privacy.textContent,'Private');
  assert.deepEqual(f.send(),{prevented:false,stopped:false});
  finish(new Response('unavailable',{status:503}));
  await new Promise(r=>setImmediate(r));
  assert.equal(f.box.hidden,true);
  assert.equal(f.cards().length,0);
});
test('Ask COSMOS shows current global stories first while keeping the earlier edition accessible',async t=>{
  t.mock.method(Date,'now',()=>Date.parse('2026-12-22T14:40:00Z'));
  const f=askFixture(t,"provide today's global developments",url=>new Response(readFileSync(root+url)));
  assert.deepEqual(f.send(),{prevented:true,stopped:true});
  await eventually(()=>f.cards().length===10);
  assert(f.cards().every(card=>todayRows.some(row=>row.title===card.children[0].textContent)));
  assert.equal(f.urls.length,3);
  assert.ok(f.urls.every(([u,m,b])=>u.startsWith('/data/')&&!m&&!b));
  assert.match(f.box.children[0].textContent,/Last 24 hours/);
});
test('Top counts, lost feeds and dated fallback never submit the private question',async t=>{
  let clock=now,offline=false;
  t.mock.method(Date,'now',()=>clock);
  const f=askFixture(t,'Top 3 world headlines',url=>!offline&&url.includes('world-briefs')?publicBriefs():new Response('unavailable',{status:503}));
  assert.deepEqual(f.send(),{prevented:true,stopped:true});
  await eventually(()=>f.cards().length===3);
  assert.match(f.box.children[0].textContent,/unavailable/);
  clock+=2*86400000;
  await f.view.show();
  assert.match(f.box.children[0].textContent,/Latest available edition.*2026/);
  assert.equal(f.cards().length,10);
  offline=true;await f.view.show();
  assert.equal(f.cards().length,0);
  assert.match(f.box.children[0].textContent,/could not be loaded/);
  assert.equal(f.box.children[2].href,'/');
  assert.ok(f.urls.every(([u,m,b])=>u.startsWith('/data/')&&!m&&!b));
});

test('December 26 edition keeps December 25 event dates distinct from publication and protects the older issues', async t=>{
  const edition=allRows.filter(x=>x.edition==='ptd_world_20261226');
  assert.equal(edition.length,12);
  assert.equal(edition.filter(x=>x.event_date==='2026-12-25').length,7);
  assert.equal(edition.filter(x=>x.event_date==='2026-12-26').length,5);
  assert.equal(new Set(edition.flatMap(x=>x.paragraphs.map(p=>p.text))).size,24);
  const at=Date.parse(edition[0].as_of);
  assert(edition.every(x=>x.as_of.startsWith('2026-12-26T')&&W.time(x)===at));
  t.mock.method(globalThis,'fetch',async path=>new Response(readFileSync(root+path,'utf8')));
  assert.deepEqual(await W.read(true,at),[...edition,...dec23,...todayRows,...rows]);
  assert.deepEqual(await W.read(true,at-600000),[...dec23,...todayRows,...rows]);
  const mix=W.merge(JSON.parse(readFileSync(root+'/data/ptd-ai-news.json','utf8')).items.filter(n=>W.time(n)<=at),allRows);
  assert(edition.every(x=>mix.some(n=>n.share===x.share)));
});

test('Full desk articles retain the exact separately reviewed text and load on the timeline',async t=>{
  const {isOriginal}=await import('./ptd_original.mjs');
  const feed=JSON.parse(readFileSync(root+'/data/ptd-ai-news.json','utf8'));
  const desk=feed.items.filter(x=>x.evidence==='desk_review_v1');
  assert.ok(desk.length);
  for(const article of desk){
    assert.ok(isOriginal(article));
    assert.equal(isOriginal({...article,title:article.title+' changed'}),false);
    assert.equal(isOriginal({...article,why_it_matters:''}),false);
  }
  t.mock.method(globalThis,'fetch',async path=>new Response(readFileSync(root+path,'utf8')));
  const now=Math.max(...feed.items.map(W.time))+1000;
  assert.deepEqual(await W.read(false,now),feed.items);
});
