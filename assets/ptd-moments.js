/* Private, member-initiated saves to COSMOS. No passive reading history is needed.
   Only public PTD item paths can be stored as source links or passed to Share. */
(()=>{
'use strict';
const site='https://ptdtoday.com',api='https://ptdtoday-cosmos-life.ptdtoday.workers.dev/api';
const mine='/?view=mine', key='cosmos_life_token_v1';
const idOk=id=>typeof id==='string'&&/^[\w-]{1,80}$/.test(id);
const valid=path=>typeof path==='string'&&/^\/(?:ai-news\/[a-f0-9]{24}\.html|media\/[\w-]{11}\.html|\?story=[a-f0-9]{24})$/.test(path);
const pathOf=url=>typeof url==='string'&&url.startsWith(site)&&valid(url.slice(site.length))?url.slice(site.length):'';
const token=()=>{try{return localStorage.getItem(key)||'';}catch{return '';}};
const trim=s=>String(s||'').trim();
const one=s=>trim(s).replace(/\s+/g,' ');
const askMark='✧ Ask COSMOS: ';
const savedMark='PTD Today · ';
const signIn=path=>'/cosmos-next.html?ptd=signin&return='+encodeURIComponent(valid(path)?path:mine);
function node(tag,text,cls){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text)el.textContent=text;
  return el;
}
function link(label,href){
  const a=node('a',label,'ptd-btn');a.href=href;a.rel='noreferrer noopener';return a;
}
async function call(route,session,body){
  if(location.origin!=='https://ptdtoday.com'||!session||session!==token())throw Error('Sign in to PTD Today.');
  const r=await fetch(api+route,{
    method:body?'POST':'GET',headers:{Authorization:'Bearer '+session,...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',credentials:'omit',redirect:'error',
    referrerPolicy:'no-referrer',signal:AbortSignal.timeout(body?30000:12000)
  });
  if(session!==token())throw Error('Account changed.');
  if(!r.ok){
    const message=r.status===401?'Sign in again to open your timeline.':r.status===429?'Please wait a moment and try again.':
      r.status===404?'This Moment is no longer available.':'COSMOS is temporarily unavailable.';
    throw Object.assign(Error(message),{status:r.status});
  }
  const data=await r.json();
  if(session!==token())throw Error('Account changed.');
  return data;
}
// No account ID, link, text or saved item is broadcast. Each tab reads its own session.
let channel;
try{
  channel=new BroadcastChannel('ptd-moments');
  channel.onmessage=event=>{
    if(event.data==='changed')dispatchEvent(new Event('ptd-moments-updated'));
  };
}catch{/* Refresh and tab visibility remain available. */}
function announce(){try{channel?.postMessage('changed');}catch{}}
function entry(raw){
  if(!idOk(raw?.id)||raw.locked||raw.kind==='sealed'||raw.source!=='mine'||!['created','scheduled'].includes(raw.event))return null;
  const timestamp=Date.parse(raw.date);
  if(!Number.isFinite(timestamp)||timestamp>Date.now())return null;
  const preview=trim(raw.preview);
  const ask=raw.kind==='text'&&preview.startsWith(askMark);
  const [,path,headline]=preview.split('\n');
  const saved=raw.kind==='text'&&preview.startsWith(savedMark)&&valid(path);
  const kind=ask?'answer':saved?path.startsWith('/media/')?'video':'article':raw.kind;
  const label=ask?'COSMOS answer':saved?(kind==='video'?'Saved video':'Saved news'):
    ({video:'Video Moment',photo:'Photo Moment',link:'Link',voice:'Voice Moment',music:'Music'})[kind]||'My Moment';
  const title=ask?preview.slice(askMark.length).split('\n')[0]:saved?headline:preview;
  return {id:raw.id,timestamp,kind,label,path:saved?path:'',title:one(title)||label,preview};
}
async function list({cursor,day}={},session=token()){
  const query=new URLSearchParams({dimension:'mine',direction:'older',limit:'48'});
  if(cursor){query.set('at',cursor.date);query.set('key',cursor.key);}
  else if(day){
    const end=new Date(day+'T00:00:00');end.setDate(end.getDate()+1);
    query.set('at',new Date(Math.min(Date.now(),+end-1)).toISOString());
  }
  const data=await call('/cosmos/journey?'+query,session);
  if(!Array.isArray(data?.items)||data.dimension!=='mine')throw Error('Unable to load your Moments.');
  const last=data.items.at(-1);
  const more=data.has_more&&last?.key&&last.date?{date:last.date,key:last.key}:null;
  return {items:data.items.map(entry).filter(Boolean),more};
}
async function answer(id,session=token()){
  if(!idOk(id))throw Error('Invalid Moment.');
  const result=await call('/unified/ask/'+encodeURIComponent(id),session);
  const match=result?.turns?.find(t=>t.moment_id===id);
  if(result?.cosmos_id!==id||!match||!(match.answer||match.short_answer))throw Error('Open this discovery in COSMOS to see the full conversation.');
  return match;
}
function content(item){
  const path=item?.share;
  if(!valid(path)||!one(item.title))throw Error('This item has no permanent PTD link.');
  const video=path.startsWith('/media/');
  const type=video?'Video':path.startsWith('/?')?'Archive':'News';
  const text=[savedMark+type,path,one(item.title),'',
    ...(video?[one(item.channel),'https://www.youtube.com/watch?v='+path.slice(7,-5)]:
      [item.note,...(item.paragraphs||[]).map(p=>trim(p?.text)),item.why_it_matters].filter(Boolean))
  ].join('\n').trim();
  const tail='\n… Open the original on PTD Today for the full story.';
  return {content_kind:'text',recipient_mode:'self',unlock_mode:'now',content_url:site+path,
    content_text:text.length<=4000?text:text.slice(0,4000-tail.length).replace(/[\ud800-\udbff]$/,'')+tail};
}
const saved=new Map(),writing=new Map(),uncertain=new Set();
let indexedAt=0;
let account='';
function reset(){
  indexedAt=0;saved.clear();writing.clear();uncertain.clear();account=token();
  for(const b of document.querySelectorAll('button.ptd-add-moment'))paint(b);
}
function ensureAccount(){if(account!==token())reset();}
function index(items){
  ensureAccount();
  for(const item of items)if(item.path)saved.set(item.path,item.id);
}
function paint(b){
  const path=b.dataset.source,done=saved.has(path),busy=writing.has(path);
  b.disabled=busy;b.dataset.saved=String(done);
  b.textContent=done?'✓ In My Timeline':busy?'Saving…':'+ Add as Moment';
  b.title=done?'View in My Timeline':'Save privately to My Timeline';
  b.setAttribute('aria-label',done?'View saved Moment in My Timeline':busy?'Saving privately':'Add as Moment to My Timeline · Only me');
}
function update(path){
  for(const b of document.querySelectorAll('button.ptd-add-moment'))if(b.dataset.source===path)paint(b);
}
async function save(item,session){
  const body=content(item),path=item.share;
  // Reconcile a prior save before writing, including retries after lost responses.
  if(uncertain.has(path)||Date.now()-indexedAt>30000){
    const recent=await list({},session);indexedAt=Date.now();
    if(session!==token())throw Error('Account changed.');
    index(recent.items);
    if(saved.has(path))return saved.get(path);
    uncertain.delete(path);
  }
  let result;
  try{result=await call('/cosmos',session,body);}
  catch(e){
    if(session===token()&&(!e.status||e.status>=500))uncertain.add(path);
    throw e;
  }
  if(!result?.ok||!idOk(result.id)){uncertain.add(path);throw Error('No confirmation.');}
  announce();return result.id;
}
const sources=new WeakMap();
function addShare(host,url){
  const path=pathOf(url);
  if(!path)return;
  const original=[...document.querySelectorAll('button.ptd-add-moment')].find(b=>b.dataset.source===path);
  if(original&&sources.has(original))mount(host,sources.get(original));
}
function mount(host,item){
  if(!host||!valid(item?.share)||!one(item.title))return;
  ensureAccount();
  const path=item.share;
  const b=node('button','','ptd-btn ptd-add-moment');b.type='button';b.dataset.source=path;
  const notice=node('span','','ptd-moment-notice');notice.setAttribute('role','status');
  sources.set(b,item);paint(b);
  b.onclick=async()=>{
    ensureAccount();
    const session=token();
    if(!session){location.assign(signIn(path));return;}
    if(saved.has(path)){location.assign(mine);return;}
    if(writing.has(path))return;
    notice.replaceChildren();
    const task=save(item,session);
    writing.set(path,task);update(path);
    try{
      const id=await task;
      if(session!==token()||writing.get(path)!==task)return;
      saved.set(path,id);
      notice.textContent='Saved privately to My Timeline.';
    }catch(e){
      if(session!==token()||writing.get(path)!==task)return;
      if(e.status===401){notice.append(link('Sign in again',signIn(path)));return;}
      notice.append(uncertain.has(path)?'Save unconfirmed. Check ':'Could not save. Try again or open ',link('My Timeline',mine),'.');
    }finally{
      if(writing.get(path)===task){writing.delete(path);update(path);}
    }
  };
  host.append(b,notice);
}
function openLink(id){
  return '/cosmos-next.html?moment='+encodeURIComponent(id);
}
function displayAnswer(host,turn){
  const q=trim(turn.question).split('\n\nPTD Today · ');
  if(q[1]){
    const [meta,title]=q[1].split('\n');
    host.append(node('h3',title),node('p',meta,'ptd-note'));
  }
  host.append(node('p',turn.answer||turn.short_answer,'ptd-private-answer'));
  const sources=node('div','','ptd-moment-sources');
  for(const s of Array.isArray(turn.sources)?turn.sources:[]){
    let url;try{url=new URL(s.url);}catch{continue;}
    if(url.protocol!=='https:'||url.username||url.password)continue;
    const a=link(s.title||url.hostname,url.href);a.target='_blank';sources.append(a);
  }
  if(sources.childElementCount)host.append(node('h3','Sources'),sources);
}
// Opening an existing Moment is deliberate. Listing, searching and sharing never mark it opened.
async function open(host,item,current,videoLookup){
  const session=token();
  if(!idOk(item?.id)||!session)return;
  const info=node('p',new Date(item.timestamp).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}),'ptd-byline');
  const body=node('div'),actions=node('div','','ptd-story-links');
  actions.append(link(item.kind==='answer'?'Continue in COSMOS':'Open in COSMOS',openLink(item.id)));
  host.append(info,body,actions);
  const validReader=()=>current()&&session===token();
  if(item.kind!=='answer'&&!item.path&&item.kind!=='text'){
    body.append(node('p','Open your Moment in COSMOS to view the original media or link.','ptd-note'));
    return;
  }
  body.textContent='Opening your Moment…';
  try{
    if(item.kind==='answer'){
      const turn=await answer(item.id,session);
      if(!validReader())return;
      host.querySelector('h2').textContent=turn.question.split('\n\nPTD Today · ')[0];
      body.replaceChildren();displayAnswer(body,turn);return;
    }
    const result=await call('/cosmos/'+encodeURIComponent(item.id)+'/open',session,{});
    if(!validReader())return;
    const value=result?.item;
    if(value?.id!==item.id||!value.can_delete||value.content_kind!=='text')throw Error();
    const text=trim(value.content_text);
    body.replaceChildren();
    if(!item.path||pathOf(value.content_url)!==item.path){
      host.querySelector('h2').textContent='My Moment';
      body.append(node('p',text,'ptd-private-answer'));return;
    }
    const [,,headline,...rest]=text.split('\n');
    host.querySelector('h2').textContent=headline;
    if(item.kind==='video'){
      const video=videoLookup(item.path);
      body.append(node('p',rest[1]||'YouTube','ptd-byline'));
      if(window.PTDVideo?.eligible(video)){
        const player=node('div');body.append(player);window.PTDVideo.mount(player,video);
      }else{
        body.append(node('p','Playback is unavailable here. The original video may have changed.','ptd-note'));
        const watch=link('Check on YouTube ↗','https://www.youtube.com/watch?v='+item.path.slice(7,-5));
        watch.target='_blank';actions.prepend(watch);
      }
    }else body.append(node('p',rest.join('\n').trim(),'ptd-private-answer'));
    const original=link(item.kind==='video'?'Video page':'Read original',item.path);
    actions.prepend(original);
    const share=node('button','Share original','ptd-btn');share.type='button';
    share.onclick=()=>window.PTDPublic.share(headline,site+item.path);
    actions.append(share);
  }catch{
    if(validReader())body.textContent='This Moment could not open here. Try opening it in COSMOS.';
  }
}
// Offer a prior answer only on an exact question AND story-context match.
async function previous(question){
  const session=token();
  if(!session||!question)return;
  const page=await list({},session);
  const candidates=page.items.filter(x=>x.kind==='answer'&&x.preview===(askMark+question).slice(0,125).trim()).slice(0,3);
  for(const hit of candidates){
    if(session!==token())return;
    const turn=await answer(hit.id,session).catch(()=>null);
    if(turn?.question===question&&token()===session)return turn;
  }
}
function direct(){
  const share=document.querySelector('meta[name="ptd-article-id"]')?.content;
  if(!valid(share)||share!==location.pathname)return;
  const host=document.querySelector('.ptd-story-links');
  if(!host)return;
  const item={share,title:document.querySelector('h1')?.textContent,
    note:document.querySelector('.ptd-event')?.textContent,
    channel:document.querySelector('main.ptd-inline-reader>p')?.textContent,
    paragraphs:[...document.querySelectorAll('.ptd-prose p,.ptd-prose h2')].map(p=>({text:p.textContent}))};
  const extra=host.lastElementChild;
  mount(host,item);
  if(extra&&!extra.classList.contains('ptd-investigate'))host.append(extra);
}
window.PTDMoments=Object.freeze({token,list,entry,content,announce,mount,addShare,index,open,openLink,previous,signIn,mine});
addEventListener('ptd-account-changed',reset);
addEventListener('pageshow',ensureAccount);
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',direct,{once:true});else direct();
})();
