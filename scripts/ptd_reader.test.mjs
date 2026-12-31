/* Real page scripts, offline fixtures. Never send an account, a like or a view to production. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {runInNewContext} from 'node:vm';
import '../assets/ptd-catalog.js';
import '../assets/ptd-world.js';
import '../assets/ptd-story.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const read=f=>readFileSync(join(root,f),'utf8').replace(/\r\n/g,'\n');
const S=globalThis.PTDStory;
const example=JSON.parse(read('data/ptd-world-20261222.json')).items[0];
const nextArticle=JSON.parse(read('data/'+globalThis.PTDWorld.editions[0].file)).items[0];
const archive=JSON.parse(read('data/ptd-editions-v1.json')).items;
const archived=archive.find(row=>row[2]==='scenario');
test('Opening an article shows every paragraph once, then its impact, and distinguishes older briefs',async()=>{
  const script=read('assets/ptd-timeline.js');
  const reader=script.slice(script.indexOf('function isArticle('),script.indexOf('function makeHeadline('));
  const open=runInNewContext(reader+'\nopenEntry',{
    W:globalThis.PTDWorld,nice:day=>day,H:null,openPanel:null,
    document:{body:{classList:{add(){}}}},requestAnimationFrame(){},closeReader(){},readerActions(){},button:()=>({}),
    el:(tag,cls,text)=>({tag,cls,text,children:[],append(...nodes){this.children.push(...nodes);},setAttribute(){},focus(){}})
  });
  const earlier=JSON.parse(read('data/ptd-ai-news.json')).items.find(x=>x.paragraphs.length===1);
  const paragraphs=['Lead','Details','Background','Outcome'].map(topic=>({text:topic+' '+('article fixture '.repeat(22)).trim()}));
  const detailed={...earlier,summary:paragraphs[0].text,paragraphs,why_it_matters:'The verified effect for local residents.'};
  const short={...detailed,paragraphs:[...paragraphs.slice(0,3),{text:paragraphs[3].text.replace(/ fixture$/,'')}]};
  const three={...detailed,paragraphs:[...paragraphs.slice(0,2),{text:paragraphs[2].text+' '+paragraphs[3].text}]};
  for(const [item,label,disclosure] of [[detailed,'AI NEWS','AI-written article.'],[earlier,'AI BRIEF','AI-written brief.'],
      [short,'AI BRIEF','AI-written brief.'],[three,'AI BRIEF','AI-written brief.'],[{...detailed,why_it_matters:''},'AI BRIEF','AI-written brief.'],
      [example,'WORLD BRIEF','AI-written world brief based on multiple sources.']]){
    let panel;
    await open({item,title:item.title,kind:'article',subjects:[item.category]},{after(node){panel=node;}},{setAttribute(){}});
    assert.equal(panel.children.find(n=>n.cls==='ptd-kicker').text,label+' · '+item.category);
    const body=panel.children.filter(n=>!n.cls&&['p','h3'].includes(n.tag)).map(n=>n.text);
    assert.deepEqual(body,[...item.paragraphs.map(p=>p.text),...(item.why_it_matters?['Why it matters',item.why_it_matters]:[])]);
    assert.ok(panel.children.at(-1).text.startsWith(disclosure));
  }
});
test('Public story keys, archive integrity, bounded private prompts and no implicit submission',async t=>{
  const url=S.link(example);
  assert.equal(url,'/cosmos-next.html?ptd=ask&story=brief-'+example.id);
  const saved=globalThis.fetch;
  t.after(()=>{globalThis.fetch=saved;});
  let requests=0,corrupt=false;
  globalThis.fetch=async(path,init)=>{
    requests++;
    assert.match(path,/^\/data\/ptd-[\w-]+\.json$/);
    assert.equal(init.credentials,'omit');
    assert.equal(init.referrerPolicy,'no-referrer');
    assert(!init.method&&!init.headers&&!init.body);
    return new Response((corrupt?'X':'')+read(path));
  };
  for(const key of ['../story','brief-','https://example.test',example.id,'news-'+example.id+'?title=made-up'])
    await assert.rejects(S.resolve(key));
  assert.equal(requests,0);
  const story=await S.resolve('brief-'+example.id);
  assert.equal(story.path,example.share);
  const query='What has happened in the Netherlands since this report?';
  const prompt=S.compose(story,query);
  assert(prompt.startsWith(query)&&prompt.includes(example.title)&&prompt.includes(example.place)&&prompt.includes(example.event_date));
  assert(prompt.includes(example.paragraphs[0].text));
  assert(S.compose({...story,excerpt:'long sentence '.repeat(200)},'a'.repeat(300)).length<=650);
  assert.throws(()=>S.compose(story,'x'.repeat(301)));
  assert.throws(()=>S.compose(story,'  a '));
  const old=await S.resolve('archive-'+archived[0]);
  assert.equal(old.path,'/?story='+archived[0]);
  assert.match(S.compose(old,query),/Hypothetical AI scenario/);
  corrupt=true;
  await assert.rejects(S.resolve('archive-'+archived[0]));
});
test('Discussion verifies production readiness before using a PTD session and recovers after a failure',async()=>{
  const window={},events=[];
  const fetch=async (url,opts)=>{
    events.push([url,opts]);
    return Response.json({service:events.length===1?'unknown':'ptd-discussion-v1',ready:true,comments:true});
  };
  runInNewContext(read('assets/ptd-engagement-config.js'),{window,fetch,location:{origin:'https://ptdtoday.com'},AbortSignal});
  const config=window.PTDDiscussionConfig;
  await assert.rejects(config.ready());
  assert.equal((await config.ready()).comments,true);
  await config.ready();
  assert.equal(events.length,2);
  for(const [url,opts] of events){
    assert.equal(url,config.endpoint+'/v1/discussion-ready');
    assert(!opts.headers&&!opts.body);
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.referrerPolicy,'no-referrer');
    assert.equal(opts.redirect,'error');
  }
});
test('One page-view identity per public record, with no private paths',()=>{
  const window={};
  runInNewContext(read('assets/ptd-engagement.js'),{window,document:{querySelector:()=>null}});
  const {viewId}=window.PTDEngagement;
  assert.equal(viewId(example.share),example.id);
  assert.equal(viewId('/?story='+archived[0]),archived[0]);
  assert.equal(viewId('/media/abcdefghijk.html'),'video-abcdefghijk');
  for(const p of ['/account','/','/?story=x','/media/abcdef.html','/ai-news/'+example.id+'.html?private=1'])assert.equal(viewId(p),'');
});
test('Only personal, already available Moments load. Saved items preserve original URLs and articles without a caption.',async()=>{
  let auth='session-1';
  const window={},requests=[],date='2026-03-12T11:12:13.000Z';
  const raw={id:'my-id',source:'mine',key:'my-id:created',event:'created',kind:'text',date};
  const fetch=async(url,options)=>{
    requests.push({url,options});
    return Response.json({dimension:'mine',items:[{...raw,preview:'My note'}],has_more:true});
  };
  runInNewContext(read('assets/ptd-moments.js'),{window,fetch,AbortSignal,URL,URLSearchParams,
    location:{origin:'https://ptdtoday.com'},localStorage:{getItem:()=>auth},
    document:{readyState:'loading',addEventListener(){}},addEventListener(){}});
  const m=window.PTDMoments;
  assert.equal(requests.length,0);
  for(const value of [{locked:true},{source:'received'},{kind:'sealed'},{date:'2198-01-01'},{id:'a/b'},{event:'upcoming'}])
    assert.equal(m.entry({...raw,...value}),null);
  assert.equal(m.entry({...raw,preview:'✧ Ask COSMOS: How are things?'}).kind,'answer');
  for(const share of ['/','/?view=mine','/cosmos-next.html?moment=example','https://external.test','/media/abcdefghijk.html?token=1'])
    assert.throws(()=>m.content({title:'Title',share}));
  for(const share of [example.share,'/?story='+archived[0],'/media/abcdefghijk.html']){
    const payload=m.content({...example,share});
    assert.equal(payload.recipient_mode,'self');assert.equal(payload.unlock_mode,'now');
    assert.equal(payload.content_url,'https://ptdtoday.com'+share);
    assert.equal(payload.content_kind,'text');
    assert.ok(payload.content_text.includes(example.title));
    assert.ok(payload.content_text.includes(share.includes('/media/')?'https://www.youtube.com/watch?v=abcdefghijk':example.paragraphs[0].text));
    assert.equal(m.entry({...raw,preview:payload.content_text.slice(0,125)}).path,share);
  }
  const long=m.content({...example,paragraphs:[{text:'🙂'.repeat(4000)}]});
  assert.ok(long.content_text.length<=4000&&long.content_text.includes('original'));
  const result=await m.list();
  assert.equal(result.items.length,1);
  await m.list({cursor:result.more});
  assert.equal(new URL(requests[1].url).searchParams.get('key'),raw.key);
  assert.equal(requests[0].options.headers.Authorization,'Bearer session-1');
  assert.equal(requests[0].options.redirect,'error');
  assert.equal(requests[0].options.cache,'no-store');
  const late=m.list();auth='session-2';await assert.rejects(late,/changed/);
  auth='';await assert.rejects(m.list(),/Sign in/);
  assert.equal(requests.length,3);
});

test('Immediate COSMOS display uses the confirmed response, then one authenticated read for ID-only follow-ups',async()=>{
  const html=read('cosmos-next.html');
  const body=html.slice(html.indexOf('async function cosmosRevealSavedAskV92'),html.indexOf('async function showStoryComposer'));
  const turn={moment_id:'id1',question:'Fixture?',answer:'test',created_at:'2026-01-01T01:23:45Z'};
  const reads=[],displayed=[];
  const world={token:'test',TOKEN_KEY:'test',localStorage:{getItem:()=> 'test'},me:{id:'owner'},UNIFIED_MARKER:'✧ Ask COSMOS: ',
    api:async path=>{reads.push(path);return {cosmos_id:'id1',turns:[turn]};},
    renderCosmos:async(...args)=>displayed.push(args.at(-1)),sheet:{hidden:false,querySelector:()=>true}};
  const reveal=runInNewContext('('+body+')',world);
  assert.ok(await reveal('id1',turn.question,{cosmos_id:'id1',turn}));assert.equal(reads.length,0);
  assert.equal(displayed[0].turns[0],turn);
  assert.ok(await reveal('id1',turn.question,{cosmos_id:'id1'}));
  assert.deepEqual(reads,['/api/unified/ask/id1']);assert.equal(displayed.length,2);
  assert.match(html,/Saved as a private Moment/);
});

const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/lib/chromium/chromium'].find(existsSync);
function browserCheck(width,article){
  const $=selector=>document.querySelector(selector);
  const check=(cond,text)=>{if(!cond)throw Error(text);};
  const until=async (fn,reason)=>{
    for(let i=0;i<550;i++){if(fn())return;await new Promise(done=>setTimeout(done,30));}
    throw Error(reason);
  };
  const activity=[],errors=[],saves=[];
  window.addEventListener('error',e=>errors.push(e.message));
  const original=window.fetch;
  let liked=false,comments=[],down=false,verify=false;
  window.fetch=async(url,options={})=>{
    const u=new URL(url,location.href);
    if(u.origin===location.origin)return original(url,options);
    if(u.pathname.startsWith('/api/cosmos')||u.pathname.startsWith('/api/unified/')){
      check(u.origin==='https://ptdtoday-cosmos-life.ptdtoday.workers.dev'&&options.headers.Authorization==='Bearer offline-test','first party session');
      if(u.pathname==='/api/cosmos/journey'){
        const date=new Date(Date.now()-2000).toISOString();
        const row={id:'saved-ask',event:'created',date,source:'mine',kind:'text',preview:'✧ Ask COSMOS: An earlier discovery'};
        return Response.json({dimension:'mine',items:[...saves.map((s,i)=>({...row,id:'save-'+i,preview:s.content_text.slice(0,125)})),row,
          {...row,id:'other',source:'received',preview:'Someone else'},{...row,id:'locked',locked:true,preview:'Locked note'}]});
      }
      if(u.pathname==='/api/cosmos'){
        const data=JSON.parse(options.body);saves.push(data);
        return Response.json({ok:true,id:'save-'+(saves.length-1)});
      }
      if(u.pathname==='/api/unified/ask/saved-ask')
        return Response.json({cosmos_id:'saved-ask',turns:[{moment_id:'saved-ask',question:'An earlier discovery',answer:'Private <b>answer</b>'}]});
      if(u.pathname.startsWith('/api/cosmos/save-')){
        const id=u.pathname.split('/')[3];
        return Response.json({item:{id,can_delete:true,...saves[Number(id.slice(5))]}});
      }
    }
    if(u.pathname==='/v1/discussion-ready')return Response.json({service:'ptd-discussion-v1',ready:true,comments:true});
    if(u.pathname.startsWith('/view/')){
      check(!options.headers&&options.credentials==='omit'&&options.referrerPolicy==='no-referrer','view privacy');
      activity.push(options.method);return Response.json({views:1});
    }
    if(u.pathname==='/v1/article'){
      if(!verify&&options.headers.Authorization)return Response.json({error:'Account verification unavailable.'},{status:503});
      if(down)return Response.json({error:'Unavailable'},{status:503});
      const data=JSON.parse(options.body||'{}');
      if(data.action==='like')liked=data.liked;
      if(data.action==='comment')comments=[{body:data.body,username:'reader',created_at:'2026-12-22T10:00:00Z',mine:true,status:'pending'}];
      return Response.json({liked,likes:+liked,comments,comment_count:0,signed_in:!!options.headers.Authorization,username:'reader'});
    }
    return Response.json({});
  };
  async function go(){
    const target=()=>[...document.querySelectorAll('.ptd-headline')].find(a=>a.getAttribute('href')===article.share);
    // Open the dated edition through real search even when the test runs months later.
    await until(()=>$('.ptd-headline')&&window.PTDStory,'timeline');
    await until(()=>window.__testFeedsDone,'all feeds');
    check(!window.PTDWorld.isBrief(article)&&!target(),'previous edition loaded first');
    // The tab resumes after a deployment. Its scripts are still the old
    // edition list. The same tab must discover, display and open the new page.
    window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
    await until(()=>window.PTDWorld.isBrief(article),'next edition on refresh');
    $('#readerSearch').click();check($('#filterDialog').open,'search dialog');
    $('#search').value=article.title;
    $('#filterForm').requestSubmit();
    await until(target,'selected headline');
    check(innerWidth===width,'unexpected viewport '+innerWidth);
    check(document.documentElement.scrollWidth<=innerWidth,'horizontal overflow on timeline');
    check(!activity.length,'headline counted');
    target().click();
    const first=()=>$('.ptd-action-row button');
    await until(()=>first()&&!first().disabled,'public actions');
    check(document.documentElement.scrollWidth<=innerWidth,'horizontal overflow in story');
    check($('.ptd-investigate').href.endsWith('brief-'+article.id),'story link');
    const correction=$('.ptd-article-help a:last-child');
    check(new URL(correction.href).searchParams.get('item')===article.share,'correction link');
    const buttons=document.querySelectorAll('.ptd-action-row button');
    buttons[2].click();
    check($('#ptdShareDialog input').value==='https://ptdtoday.com'+article.share,'public share link');
    check($('#ptdShareDialog .ptd-add-moment')&&saves.length===0,'save in share menu, without passive saves');
    $('#ptdShareDialog').close();
    buttons[1].click();
    check(!$('.ptd-discussion a').hidden&&$('.ptd-discussion form').hidden,'guest sign-in');
    localStorage.setItem('cosmos_life_token_v1','offline-test');
    window.dispatchEvent(new Event('ptd-account-changed'));
    await until(()=>$('.ptd-action-status').textContent.includes('Showing public comments only'),'public fallback');
    check($('.ptd-discussion form').hidden&&!$('.ptd-discussion a').hidden,'no member information while offline');
    verify=true;
    $('.ptd-action-status + button').click();
    await until(()=>!$('.ptd-discussion form').hidden,'signed-in composer');
    first().click();await until(()=>liked&&first().getAttribute('aria-pressed')==='true','like');
    first().click();await until(()=>!liked&&first().getAttribute('aria-pressed')==='false','unlike');
    down=true;
    $('#ptdComment').value='Literal <b>text</b>';
    $('.ptd-discussion form').requestSubmit();
    await until(()=>$('.ptd-action-status').textContent==='Unavailable','failed post');
    check($('#ptdComment').value==='Literal <b>text</b>','preserved draft');
    down=false;
    $('.ptd-discussion form').requestSubmit();
    await until(()=>$('.ptd-comment'),'comment');
    check(!$('.ptd-comment b')&&$('.ptd-comment').innerText.includes('Awaiting review'),'pending comment escaped');
    await until(()=>activity.length===1,'first view');
    const add=$('.ptd-story-links .ptd-add-moment');
    add.click();add.click();
    await until(()=>add.dataset.saved==='true','confirmed save');
    check(saves.length===1&&saves[0].recipient_mode==='self'&&saves[0].content_text.includes(article.title),'one private save');
    $('.ptd-inline-close').click();
    check(!$('.ptd-inline-reader'),'close reader');
    target().click();await until(()=>activity.length===2,'repeat view');
    check(activity.join(',')==='POST,GET','repeat count');
    first().dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    check(!$('.ptd-inline-reader'),'escape reader');
    $('#openFilters').click();$('#resetFilters').click();
    $('#olderDay').click();check(!$('#returnToday').hidden,'previous day');
    $('#returnToday').click();check($('#returnToday').hidden,'today');
    $('#readerSearch').click();$('#search').value='Local video fixture';$('#filterForm').requestSubmit();
    $('#country').click();
    const turkey=$('#choices button[data-value="TR"]');
    check(turkey?.textContent.includes('1 video'),'separate video count');
    turkey.click();
    check(!$('#countryVideoJump').hidden,'video choice when no matching articles');
    $('#countryVideoJump').click();
    check($('[data-lane="videos"]').getAttribute('aria-pressed')==='true','video lane');
    check($('.ptd-headline')?.textContent.includes('Local video fixture'),'country retained for video');
    $('.ptd-headline').click();
    await until(()=>$('.ptd-add-moment'),'video save control');
    $('.ptd-add-moment').click();
    await until(()=>$('.ptd-add-moment[data-saved="true"]'),'saved video');
    check(saves.length===2&&saves[1].content_text.includes('youtube.com/watch?v=abcdefghijk'),'video reference');
    $('[data-lane="mine"]').click();
    await until(()=>document.querySelectorAll('.ptd-headline').length===3,'real Moments');
    check(location.search==='?view=mine'&&!$('#rail').innerText.includes('Locked note'),'private route');
    const newTab=new BroadcastChannel('ptd-moments');
    saves.push({...saves[0],content_text:'Another tab just saved this'});
    newTab.postMessage('changed');
    await until(()=>document.querySelectorAll('.ptd-headline').length===4,'another tab updated My Timeline');
    newTab.close();
    check(document.documentElement.scrollWidth<=innerWidth,'overflow on My Timeline');
    const moment=title=>[...document.querySelectorAll('.ptd-headline')].find(a=>a.textContent.includes(title));
    moment('Local video fixture').click();
    await until(()=>$('.ptd-inline-reader')?.innerText.includes('Play on YouTube'),'play saved video');
    moment(article.title).click();
    await until(()=>$('.ptd-private-answer')?.innerText.includes(article.paragraphs[0].text),'unmodified saved story');
    moment('An earlier discovery').click();
    await until(()=>$('.ptd-private-answer')?.innerText.includes('Private <b>answer</b>'),'original answer');
    check(!$('.ptd-private-answer b'),'answer escaped');
    localStorage.removeItem('cosmos_life_token_v1');
    window.dispatchEvent(new Event('ptd-account-changed'));
    check(!$('.ptd-headline')&&!$('.ptd-private-answer')&&$('#historyTools').innerText.includes('Sign in'),'account change clears Moments');
    $('[data-lane="news"]').click();check(!location.search.includes('mine'),'exit personal view');
    check(!errors.length,errors.join(' '));
    return 'passed at '+width;
  }
  window.addEventListener('load',()=>go().catch(e=>'failed at '+width+' '+e.message).then(s=>original('/result',{method:'POST',body:s})));
}
test('Offline browser checks for mobile and desktop story actions', {skip:!chrome,timeout:185000},async t=>{
  for(const width of [360,1366]){
    const profile=mkdtempSync(join(tmpdir(),'ptd-offline-'));
    let complete;
    const result=new Promise(done=>{complete=done;});
    const server=createServer((req,res)=>{
      const path=new URL(req.url,'http://localhost').pathname;
      res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'");
      if(path==='/result'&&req.method==='POST'){
        let data='';req.on('data',d=>{data+=String(d).slice(0,200);});req.on('end',()=>{res.end('ok');complete(data);});return;
      }
      if(path==='/'){
        res.setHeader('Content-Type','text/html; charset=utf-8');
        return res.end('<!doctype html><body style="margin:0"><iframe src="/reader" width="'+width+'" height="844" style="border:none"></iframe>');
      }
      if(path==='/reader'){
        res.setHeader('Content-Type','text/html; charset=utf-8');
        return res.end(read('index.html').replace('<head>','<head><script>('+browserCheck.toString()+')('+width+','+JSON.stringify(nextArticle).replaceAll('<','\\u003c')+');</script>'));
      }
      if(!/^\/(?:assets\/ptd-[\w-]+\.(?:js|css)|data\/ptd-[\w-]+\.json)$/.test(path)||!existsSync(join(root,path))){
        res.writeHead(404);return res.end();
      }
      let data=read(path);
      if(path==='/data/ptd-videos.json'){
        const now=new Date().toISOString();
        data=JSON.stringify({version:1,public_only:true,items:[{
          id:'abcdefghijk',share:'/media/abcdefghijk.html',url:'https://www.youtube.com/watch?v=abcdefghijk',
          title:'Local video fixture',category:'Technology',countries:['TR'],channel:'Associated Press',
          channel_id:'UC52X5wxOL_s5yw0dQk7NtgA',min_views_met:1000,verified_at:now,published_at:now
        }]});
      }
      if(['/assets/ptd-engagement-config.js','/assets/ptd-moments.js'].includes(path))data=data.replace("location.origin!=='https://ptdtoday.com'","false");
      if(path==='/assets/ptd-timeline.js')data=data.replace('const initial=refresh();','const initial=refresh();initial.then(()=>window.__testFeedsDone=true);');
      if(path==='/assets/ptd-world.js')data=data.replace('].map(Object.freeze));','].slice(1).map(Object.freeze));');
      res.setHeader('Content-Type',(path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'application/json')+'; charset=utf-8');
      res.end(data);
    });
    await new Promise(done=>server.listen(0,'127.0.0.1',done));
    const browser=spawn(chrome,
      ['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--no-first-run','--disable-background-networking','--disable-extensions',
      '--user-data-dir='+profile,'--window-size=1440,1024','http://127.0.0.1:'+server.address().port+'/'],
      {stdio:'ignore',env:{HOME:profile,PATH:process.env.PATH,LANG:'en_US.UTF-8'}});
    browser.on('error',e=>complete(e.message));browser.once('exit',code=>complete('Early exit '+code));
    const timer=setTimeout(()=>complete('Browser timeout '+width),75000);
    try{assert.equal(await result,'passed at '+width);t.diagnostic('Timeline, sharing controls, guest, member, retry and views at '+width);}
    finally{
      clearTimeout(timer);server.closeAllConnections();server.close();
      if(browser.exitCode===null&&browser.signalCode===null){
        const closed=new Promise(done=>browser.once('close',done));
        browser.kill();
        const force=setTimeout(()=>browser.kill('SIGKILL'),4000);
        await closed;clearTimeout(force);
      }
      rmSync(profile,{recursive:true,force:true,maxRetries:4});
    }
  }
});

test('the default global news timeline has no promotional heading for one subject',()=>{
  const home=read('index.html');
  assert.doesNotMatch(home,/id="analysisLink"|href="\/analysis\/"|Energy (?:&amp;|&) technology ·/i);
  assert.doesNotMatch(read('assets/ptd-timeline.js'),/analysisLink/);
  assert.match(read('support.html'),/href="\/analysis\/"/);
  assert.match(read('analysis/index.html'),/Energy &amp; technology/);
});
