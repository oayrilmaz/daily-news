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
const archive=JSON.parse(read('data/ptd-editions-v1.json')).items;
const archived=archive.find(row=>row[2]==='scenario');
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
const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/lib/chromium/chromium'].find(existsSync);
function browserCheck(width,article){
  const $=selector=>document.querySelector(selector);
  const check=(cond,text)=>{if(!cond)throw Error(text);};
  const until=async (fn,reason)=>{
    for(let i=0;i<550;i++){if(fn())return;await new Promise(done=>setTimeout(done,30));}
    throw Error(reason);
  };
  const activity=[],errors=[];
  window.addEventListener('error',e=>errors.push(e.message));
  const original=window.fetch;
  let liked=false,comments=[],down=false,verify=false;
  window.fetch=async(url,options={})=>{
    const u=new URL(url,location.href);
    if(u.origin===location.origin)return original(url,options);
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
        return res.end(read('index.html').replace('<head>','<head><script>('+browserCheck.toString()+')('+width+','+JSON.stringify(example).replaceAll('<','\\u003c')+');</script>'));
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
      if(path==='/assets/ptd-engagement-config.js')data=data.replace("location.origin!=='https://ptdtoday.com'","false");
      if(path==='/assets/ptd-timeline.js')data=data.replace('const initial=refresh();','const initial=refresh();initial.then(()=>window.__testFeedsDone=true);');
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
