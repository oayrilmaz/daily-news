/* PTD Today public timeline. The geography controls are independent of the content view. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const {el,external}=window.PTDPublic;
const params = new URLSearchParams(location.search);
if (['summary','map','outlook','focus','country'].some(k=>params.has(k))) {
  location.replace('/intelligence.html'+location.search+location.hash);return;
}
if (/^#[A-Za-z0-9_-]{5,160}$/.test(location.hash)) {
  location.replace('/cosmos-original-home.html'+location.hash);return;
}
const {classify,byCode,regions,countries,subjects,normalize,displayPublisher}=window.PTDCatalog;
const list=d=>Array.isArray(d)?d:Array.isArray(d?.items)?d.items:[];
const str=v=>typeof v==='string'?v.trim():'';
const samePath=(value,pattern)=>{
  if(!value)return '';
  const u=external(value);
  return u&&(u.origin===location.origin||u.hostname==='ptdtoday.com')&&!u.search&&!u.hash&&pattern.test(u.pathname)?u.pathname:'';
};
function dayOf(date){
  const d=new Date(date);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
const today=dayOf(Date.now());
const nice=day=>new Date(day+'T12:00:00').toLocaleDateString(undefined,{month:'long',day:'numeric',year:'numeric'});
const clock=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'});
const groups=new Map();
const defaults={query:'',region:'',country:'',subject:'',day:''};
const kinds={news:'AI News',media:'Video',intelligence:'Archived scenario',questions:'COSMOS Q&A'};
const filterNames={region:'Region',country:'Country',subject:'Topic'};
const unselected={region:'Global',country:'All countries',subject:'All topics'};
let all=[],active=[],lane='news',limit=60,selected=today,failed=0,worldFailed=false;
let filters={...defaults},dates=[],editing='',ready=false;
const named={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' ',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',ndash:'–',mdash:'—',hellip:'…'};
function headline(value){
  // Decode publisher punctuation without interpreting HTML.
  return str(value).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi,(token,key)=>{
    if(key[0]!=='#')return Object.hasOwn(named,key)?named[key]:token;
    const n=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):Number(key.slice(1));
    return n>=32&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):token;
  });
}
async function read(path,world=false){
  try{
    const r=await fetch(path,{cache:'no-cache',credentials:'omit'});
    if(!r.ok)throw Error();
    return await r.json();
  }catch{
    if(world)worldFailed=true;else failed++;
    return null;
  }
}
function row(raw,type,date,url,extra={}){
  const title=headline(raw.title||raw.question);
  const timestamp=Date.parse(date);
  if(!title||!url||!Number.isFinite(timestamp)||timestamp>Date.now()+300000)return null;
  const publisher=str(raw.publisher||raw.channel);
  const labels=extra.subjects?extra:classify({...raw,title});
  const summary=str(raw.summary||raw.short_answer||raw.lede||raw.ai?.summary);
  const search=[title,publisher,displayPublisher(publisher),raw.category,summary,...labels.regions,...labels.subjects,
    ...labels.countries.map(key=>byCode.get(key).name)].join(' ').toLocaleLowerCase();
  return {title,type,timestamp,day:dayOf(timestamp),url,publisher,search,...labels,...extra};
}
function aiNews(x){
  if(!x||x.type!=='ai_news'||x.visibility!=='public'||!['corroborating_headline_metadata','source_review_v2'].includes(x.evidence)||!Array.isArray(x.sources)||x.sources.length<2)return null;
  const path=samePath(x.share,/^\/ai-news\/[a-f0-9]{24}\.html$/);
  if(!path||!subjects.includes(x.category)||!Array.isArray(x.countries)||!x.countries.every(c=>byCode.has(c)))return null;
  const labels={countries:x.countries,regions:[...new Set(x.countries.flatMap(c=>byCode.get(c).regions))],subjects:[x.category]};
  return row({...x,publisher:'PTD Today'},x.evidence==='source_review_v2'?'news':'intelligence',x.published_at,path,{...labels,archiveKind:x.evidence==='source_review_v2'?'':'earlier brief'});
}
function scenario(x){
  const id=str(x.development_id||x.id);
  return /^dev_[A-Za-z0-9_-]+$/.test(id)?row(x,'intelligence',x.created_at,'/articles/'+id+'.html'):null;
}
function archived(x){
  const path=samePath(x.url,/^\/(?:articles|ai|ai-news)\/[\w-]+\.html$/);
  if(!path||!x.created_at)return null;
  return row(x,'intelligence',x.created_at.includes('T')?x.created_at:x.created_at+'T12:00:00',path,{...classify(x),archiveKind:x.archive_kind||'scenario',dateOnly:!x.created_at.includes('T')});
}
function video(x){
  if(!window.PTDVideoPolicy?.eligible(x))return null;
  const id=str(x.id);
  return /^[A-Za-z0-9_-]+$/.test(id)?row(x,'media',x.published_at,'/media/'+id+'.html',{source:str(x.url)&&external(x.url)?.href}):null;
}
function question(x,source){
  if(x.visibility!=='public'||x.type!=='cosmos_editorial_question'||x.source!==source)return null;
  const path=samePath(x.url||x.public_url,/^\/q\/(?:trends\/global-|realqa-)[a-z0-9-]+\.html$/);
  return row(x,'questions',x.published_at,path);
}
function unique(items){
  const seen=new Map(),counts=new Map();
  for(const x of items.filter(Boolean)){
    const key=x.source||x.url;
    if(seen.has(key))continue;
    // Every report in a GDELT batch has the same time. Alternate the
    // publishers within that time, keeping all other timestamps in order.
    const batch=x.timestamp+'|'+x.publisher;
    x.order=x.indexed?(counts.get(batch)||0):0;
    if(x.indexed)counts.set(batch,x.order+1);
    seen.set(key,x);
  }
  return [...seen.values()].sort((a,b)=>b.timestamp-a.timestamp||a.order-b.order);
}
function match(x,ignore=''){
  if((lane==='all'?'news':lane)!==x.type)return false;
  if(ignore!=='region'&&filters.region&&!x.regions.includes(filters.region))return false;
  if(ignore!=='region'&&ignore!=='country'&&filters.country&&!x.countries.includes(filters.country))return false;
  if(ignore!=='subject'&&filters.subject&&!x.subjects.includes(filters.subject))return false;
  if(filters.query&&!x.search.includes(filters.query.toLocaleLowerCase()))return false;
  return !filters.day||x.day<=filters.day;
}
function selectorLabels(){
  for(const key of Object.keys(filterNames)){
    const v=filters[key];
    const label=(key==='country'?byCode.get(v)?.name:v)||unselected[key];
    $(key).textContent=label;
    $(key).setAttribute('aria-label',filterNames[key]+', '+label);
    $(key).classList.toggle('chosen',!!v);
  }
  $('clearAll').hidden=!Object.values(filters).some(Boolean);
}
function displayChoices(){
  const key=editing,search=normalize($('findCountry').value);
  const choices=$('choices');
  const found=all.filter(x=>match(x,key));
  const counts=new Map();
  for(const x of found)for(const k of x[key==='country'?'countries':key+'s'])counts.set(k,(counts.get(k)||0)+1);
  choices.replaceChildren();
  function add(value,label,count){
    const b=el('button');b.type='button';b.dataset.value=value;
    b.setAttribute('aria-pressed',String(filters[key]===value));
    b.append(el('span','',label),el('small','',String(count)));
    b.onclick=()=>{
      filters[key]=value;
      // One region change always starts at all its countries.
      if(key==='region')filters.country='';
      if(key==='country'&&value&&!filters.region)filters.region=byCode.get(value).regions[0];
      $('picker').close();limit=60;render();
    };
    choices.append(b);
  }
  add('',unselected[key],found.length);
  if(key==='country'){
    const options=countries.filter(c=>(!filters.region||c.regions.includes(filters.region))&&
      (!search||normalize([c.name,c.code,c.code==='TR'?'Turkey':c.code==='US'?'USA America':c.code==='GB'?'UK Britain':''].join(' ')).includes(search)));
    // Show countries with stories first, while keeping the entire region searchable.
    for(const c of options.filter(c=>counts.has(c.code)))add(c.code,c.name,counts.get(c.code));
    const other=options.filter(c=>!counts.has(c.code));
    if(other.length)choices.append(el('p','','No matching stories in these countries'));
    for(const c of other)add(c.code,c.name,0);
    if(!options.length)choices.append(el('p','',filters.region?'No matching country in '+filters.region+'.':'No matching country.'));
  }else{
    for(const name of key==='region'?regions:subjects)add(name,name,counts.get(name)||0);
  }
}
document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{
  editing=b.dataset.filter;
  $('pickerTitle').textContent=editing==='country'&&filters.region?filters.region:filterNames[editing];
  $('findCountry').value='';$('findCountry').hidden=editing!=='country';
  displayChoices();$('picker').showModal();$('picker').scrollTop=0;
});
$('findCountry').oninput=()=>{displayChoices();$('picker').scrollTop=0;};
function dateHeader(day){
  selected=day;
  $('dayName').textContent=day===today?'TODAY':new Date(day+'T12:00:00').toLocaleDateString(undefined,{weekday:'long'}).toUpperCase();
  $('dayDate').textContent=nice(day);
  const i=dates.indexOf(day);
  $('olderDay').disabled=i<0||i>=dates.length-1;
  $('newerDay').disabled=i<=0;
}
function makeHeadline(x,i){
  const r=el('div','ptd-row'+(i%2?' right':''));
  const a=el('a','ptd-headline');a.href=x.url;
  const label=['news','intelligence'].includes(x.type)?(x.archiveKind==='earlier brief'?'Earlier AI brief':kinds[x.type])+' · '+(filters.subject||x.subjects[0]):kinds[x.type];
  const detail=[displayPublisher(x.publisher)||x.regions[0],x.dateOnly?'':(x.indexed?'Indexed ':'')+clock.format(x.timestamp)].filter(Boolean);
  const meta=el('small');
  meta.append(el('span','ptd-kind',label),document.createTextNode(' · '+detail.join(' · ')));
  a.append(el('strong','',x.title),meta);r.append(a);return r;
}
function reset(){
  filters={...defaults};limit=60;render();
}
// A fresh visit always starts at Global. Only a return from the story just
// opened in this tab should restore the reader's filters and scroll position.
const returnKey='ptd-timeline-return-v3';
$('rail').addEventListener('click',event=>{
  const a=event.target.closest('a.ptd-headline');
  if(!a||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  const state={lane,filters,limit,y:scrollY,story:a.href,at:Date.now()};
  try{window.history.replaceState({...window.history.state,ptdView:state},'');}catch{}
  try{sessionStorage.setItem(returnKey,JSON.stringify(state));}catch{}
});
function restore(){
  let saved;
  if(performance.getEntriesByType('navigation')[0]?.type==='back_forward')saved=window.history.state?.ptdView;
  try{
    const last=JSON.parse(sessionStorage.getItem(returnKey));
    sessionStorage.removeItem(returnKey);
    if(!saved&&last&&last.story===document.referrer&&Date.now()-last.at<3600000)saved=last;
  }catch{}
  if(!saved||!['all',...Object.keys(kinds)].includes(saved.lane)||!saved.filters)return 0;
  const f=saved.filters;
  if((f.region&&!regions.includes(f.region))||(f.country&&!byCode.has(f.country))||
    (f.subject&&!subjects.includes(f.subject))||(f.day&&!/^\d{4}-\d{2}-\d{2}$/.test(f.day)))return 0;
  filters={region:str(f.region),country:str(f.country),subject:str(f.subject),query:str(f.query),day:str(f.day)};
  lane=saved.lane==='all'?'news':saved.lane;
  limit=Number.isInteger(saved.limit)?Math.max(60,Math.min(saved.limit,all.length)):60;
  return Number.isFinite(saved.y)?Math.max(0,saved.y):0;
}
function render(keep=false){
  selectorLabels();
  if(!ready)return;
  active=all.filter(x=>match(x));
  const rail=$('rail');rail.replaceChildren();groups.clear();
  const isFiltered=Object.values(filters).some(Boolean);
  dates=[...new Set(active.map(x=>x.day))];
  const showToday=!isFiltered&&dates[0]!==today;
  if(showToday)dates.unshift(today);
  function section(day){
    const s=el('section','ptd-day');s.dataset.day=day;
    if(day!==today)s.append(el('h2','ptd-day-label',nice(day)));
    groups.set(day,s);rail.append(s);return s;
  }
  if(showToday)section(today).append(el('p','ptd-empty ptd-empty-today',
    active.length?'No entries yet today. Latest available entries below.':lane==='news'?'No source-reviewed news published yet. Historical AI content is in Archive.':'No entries available right now.'));
  let position=0;
  for(const x of active.slice(0,limit)){
    if(!groups.has(x.day)){section(x.day);position=0;}
    groups.get(x.day).append(makeHeadline(x,position++));
  }
  if(!dates.length){
    const box=el('div','ptd-empty','No matching entries for these filters.');
    const b=el('button','ptd-plain','Clear filters');b.type='button';b.onclick=reset;box.append(b);
    rail.append(box);
  }
  if(active.length>limit){
    const b=el('button','ptd-btn','Load older entries');b.type='button';
    b.onclick=()=>{const y=scrollY;limit+=60;render(true);scrollTo(0,y);};
    const more=el('div','ptd-more');more.append(b);rail.append(more);
  }
  const status=[filters.query,filters.day?'Through '+nice(filters.day):'',
    isFiltered?active.length+(active.length===1?' entry':' entries'):'',
    worldFailed&&['all','news'].includes(lane)?'AI news feed not available yet':'',failed?'Some feeds unavailable':''];
  $('filterStatus').textContent=[lane==='intelligence'?'Historical AI content — not current news': '',...status].filter(Boolean).join(' · ');
  document.querySelectorAll('[data-lane]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.lane===lane)));
  if(!keep){scrollTo(0,0);dateHeader(dates[0]||filters.day||today);}
  else dateHeader(selected);
  if($('picker').open)displayChoices();
}
function go(day){
  const index=active.findIndex(x=>x.day===day);
  if(index>=limit){limit=index+60;render(true);}
  const sec=groups.get(day);
  if(sec)scrollTo({top:day===dates[0]?0:sec.getBoundingClientRect().top+scrollY-topHeight(),behavior:'auto'});
  dateHeader(day);
}
function topHeight(){
  const top=document.querySelector('.ptd-top-shell');
  return getComputedStyle(top).position==='sticky'?top.offsetHeight:0;
}
function dateMove(delta){
  const i=dates.indexOf(selected);
  if(i>=0&&dates[i+delta])go(dates[i+delta]);
}
$('olderDay').onclick=()=>dateMove(1);
$('newerDay').onclick=()=>dateMove(-1);
$('oneTouch').onclick=()=>$('oneTouchMenu').showModal();
document.querySelectorAll('.ptd-dialog').forEach(d=>{
  d.querySelector('[data-close]').onclick=()=>d.close();
  d.addEventListener('click',e=>{if(e.target===d)d.close();});
});
$('goToday').onclick=()=>{$('oneTouchMenu').close();filters.day='';limit=60;render();};
$('shareHome').onclick=()=>{$('oneTouchMenu').close();window.PTDPublic.share('PTD Today — AI-powered global news and intelligence','https://ptdtoday.com/');};
$('combined').onclick=()=>{$('oneTouchMenu').close();lane='intelligence';limit=60;render();};
$('openFilters').onclick=()=>{
  $('oneTouchMenu').close();$('search').value=filters.query;$('dateFilter').value=filters.day;
  $('dateFilter').max=today;$('filterDialog').showModal();
};
$('filterForm').onsubmit=e=>{
  e.preventDefault();
  filters.query=$('search').value.trim();filters.day=$('dateFilter').value;
  $('filterDialog').close();limit=60;render();
};
$('resetFilters').onclick=()=>{$('filterDialog').close();reset();};
$('clearAll').onclick=reset;
document.querySelectorAll('[data-lane]').forEach(b=>b.onclick=()=>{lane=b.dataset.lane;limit=60;render();});
let raf=0;
addEventListener('scroll',()=>{
  if(raf)return;
  raf=requestAnimationFrame(()=>{
    raf=0;let chosen=dates[0];
    const threshold=topHeight()+14;
    for(const [day,sec] of groups){if(sec.getBoundingClientRect().top<=threshold)chosen=day;else break;}
    if(chosen&&chosen!==selected)dateHeader(chosen);
  });
},{passive:true});
(async()=>{
  const [brief,media,editorial,qa,history,news,archive]=await Promise.all([
    read('/briefs/daily-ai.json'),read('/data/media.json'),read('/data/cosmos-public-timeline.json'),
    read('/data/cosmos-openai-qa-timeline.json'),read('/data/ptd-timeline-history.json'),read('/data/ptd-ai-news.json',true),read('/data/ptd-archive-index.json')
  ]);
  if(news?.version!==1||news?.public_only!==true||!Array.isArray(news?.items))worldFailed=true;
  const valid=d=>list(d).filter(x=>x&&typeof x==='object');
  all=unique([
    ...valid(news).filter(()=>!worldFailed).map(aiNews),
    ...valid(brief).map(scenario),
    ...valid(qa).filter(()=>qa.public_only===true).map(x=>question(x,'openai_verified_stackexchange')),
    ...valid(editorial).filter(()=>editorial.public_only===true).map(x=>question(x,'ptdtoday_approved')),
    ...valid(media).map(video),...valid(archive).map(archived),...valid(history).map(scenario)
  ]);
  const y=restore();
  ready=true;render();
  if(y)scrollTo(0,y);
})().catch(()=>{$('filterStatus').textContent='Unable to load the timeline. Please refresh.';$('rail').replaceChildren();});
})();
