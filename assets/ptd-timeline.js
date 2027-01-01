/* PTD Today public timeline. The geography controls are independent of the content view. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const {el}=window.PTDPublic;
const {byCode,regions,countries,subjects,normalize,countryGroup,countryEdition,countryCounts}=window.PTDCatalog;
const str=v=>typeof v==='string'?v.trim():'';
function dayOf(date){
  const d=new Date(date);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
let today=dayOf(Date.now());
const nice=day=>new Date(day+'T12:00:00').toLocaleDateString(undefined,{month:'long',day:'numeric',year:'numeric'});
const clock=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'});
const groups=new Map();
const defaults={query:'',region:'',country:'',subject:'',day:''};
const filterNames={region:'Region',country:'Country',subject:'Topic'};
const unselected={region:'Global',country:'All countries',subject:'All topics'};
let all=[],active=[],lane='news',limit=60,selected=today,worldFailed=false;
let filters={...defaults},dates=[],editing='',ready=false;
const W=window.PTDWorld;
let live=[],desk=[],briefFailed=false;
let newsRows=[],videoRows=[],myRows=[],historyItems=[],historyMore=false,historyEnabled=false,historyError='',historySeq=0,historyBusy=false,openPanel=null,videoFailed=false;
const H=window.PTDHistory,M=window.PTDMoments;
let cursor=null,reading=false,signInNeeded=false,updateDue=false;
let publicFilters=null,mineFilters={...defaults};
const activityLabels={article:'Article opened',video:'Video opened',question:'AI question',discovery:'Discovery opened',search:'Search',like:'Liked',comment:'Commented',share:'Shared link'};
// A stale cache, bookmark or old session must never restore an imported lane.
function aiNews(x){
  const deskItem=W.isBrief(x);
  if(!deskItem&&(!x || x.edition!=='ptd_original_v1' || x.publisher!=='PTD Today' ||
     x.type!=='ai_news' || x.visibility!=='public' || !['source_review_v2','desk_review_v1'].includes(x.evidence) || (x.evidence==='desk_review_v1'&&!isArticle(x)) ||
     !/^[a-f0-9]{24}$/.test(x.id) || x.share!=='/ai-news/'+x.id+'.html' ||
     x.sources!==undefined || x.url!==undefined || !subjects.includes(x.category) ||
     !Array.isArray(x.countries)||!x.countries.every(c=>byCode.has(c))))return null;
  const title=str(x.title),timestamp=W.time(x);
  if(!title||!Number.isFinite(timestamp)||timestamp>Date.now()+300000)return null;
  const countries=x.countries, regions=[...new Set(countries.flatMap(c=>byCode.get(c).regions))];
  const search=[title,x.place,x.category,x.summary,...regions,...countries.map(c=>byCode.get(c).name)]
    .join(' ').toLocaleLowerCase();
  return {title,timestamp,day:dayOf(timestamp),url:x.share,search,countries,regions,subjects:[x.category],kind:'article',item:x};
}
// Public editions have their own small date index and immutable monthly text.
// They do not go through the news writer, current-news shortcut or the video filter.
const editions = (()=>{
  const expected='03e2cc002794651c3b3a2c0a6b17769afe4ba16672f54da041d98f5f83a0ca8b';
  const labels={scenario:'AI scenario',desk:'AI Desk',brief:'Earlier AI brief',headline:'Earlier headline'};
  const cache=new Map(), byRef=new Map();
  let manifest=null, rows=null;
  function category(topic){
    if(subjects.includes(topic))return topic;
    if(['Markets','OEM/EPC'].includes(topic))return 'Business & economy';
    if(['Data Centers','AI-in-energy'].includes(topic))return 'Technology';
    if(topic==='Policy')return 'Politics';
    return 'Energy & power';
  }
  async function load(url,hash){
    const r=await fetch(url+'?v='+hash.slice(0,12),{credentials:'omit',referrerPolicy:'no-referrer',
      redirect:'error',signal:AbortSignal.timeout(12000)});
    if(!r.ok)throw Error('Edition unavailable');
    const text=(await r.text()).replace(/\r\n/g,'\n').trimEnd()+'\n';
    const sum=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)));
    if(Array.from(sum,b=>b.toString(16).padStart(2,'0')).join('')!==hash)throw Error('Edition mismatch');
    return JSON.parse(text);
  }
  async function read(){
    if(rows)return rows;
    const data=await load('/data/ptd-editions-v1.json',expected);
    if(data.version!==1||data.publisher!=='PTD Today'||data.public_only!==true||!data.items?.length)throw Error('Bad index');
    const refs=new Map();
    const parsed=data.items.map(([id,stamp,kind,title,topic,codes,area,dateSource])=>{
      const timestamp=Date.parse(stamp),month=stamp.slice(0,7);
      if(!Object.hasOwn(labels,kind)||!Number.isFinite(timestamp)||!/^[0-9a-f]{24}$/.test(id)||
        !/^\d{4}-\d\d$/.test(month)||!data.months[month]||!codes.every(c=>byCode.has(c)))throw Error('Bad record');
      // The private history service uses a stable article ID. Its internal key
      // is mapped back to the actual reader URL before any link is displayed.
      const ref='/ai-news/'+id+'.html',url='/?story='+id;
      if(refs.has(ref))throw Error('Duplicate archive ID');
      const areas=new Set(codes.flatMap(c=>byCode.get(c).regions));
      if(regions.includes(area))areas.add(area);
      if(area==='LATAM'&&!areas.size){areas.add('South America');areas.add('Central America & Caribbean');}
      const cat=category(topic);
      const item={archived:true,id,kind,month,topic,area,title,share:url,ref,category:cat,countries:codes,dateSource};
      const search=[title,labels[kind],topic,cat,...areas,...codes.map(c=>byCode.get(c).name)].join(' ').toLocaleLowerCase();
      const row={title,url,day:dayOf(timestamp),timestamp,search,countries:codes,regions:[...areas],subjects:[cat],kind:'article',item};
      refs.set(ref,row);
      return row;
    });
    for(const [k,v] of refs)byRef.set(k,v);
    manifest=data;rows=parsed;
    return rows;
  }
  function content(item){
    if(!cache.has(item.month)){
      const url='/data/ptd-issue-'+item.month+'.json';
      const work=load(url,manifest.months[item.month]).then(d=>{
        if(d.month!==item.month||!d.bodies)throw Error('Invalid edition');
        return d.bodies;
      }).catch(e=>{cache.delete(item.month);throw e;});
      cache.set(item.month,work);
    }
    return cache.get(item.month);
  }
  async function open(item,panel,current){
    const row=byRef.get(item.ref);
    const at=new Date(row.timestamp).toLocaleString(undefined,{dateStyle:'long',timeStyle:'short'});
    const explanation=item.kind==='scenario'?'An AI-generated scenario from the PTD Today archive. It describes possibilities.':
      item.kind==='desk'?'Historical AI Desk analysis. Read it in the context of its original date.':
      item.kind==='brief'?'An excerpt from a previous PTD Today news edition.':
      'An early AI headline based on reports available at the time. It has not been independently reverified.';
    const region=item.area?' · '+item.area:'';
    panel.append(el('p','ptd-byline','PTD Today · '+at+region),el('p','ptd-note',explanation+
      (item.dateSource==='commit'?' The date comes from the original publication commit.':'')));
    const body=el('div','ptd-edition-text');
    panel.append(body);
    const display=async()=>{
      body.replaceChildren(el('p','ptd-note','Opening this edition…'));
      try{
        const entries=(await content(item))[item.id];
        if(!current())return;
        if(!entries?.length)throw Error('Article unavailable');
        const text=document.createDocumentFragment();
        let list=null;
        for(const [kind,line] of entries){
          if(kind==='li'){
            if(!list){list=el('ul');text.append(list);}
            list.append(el('li','',line));
          }else{
            list=null;text.append(el(kind==='h'?'h3':'p','',line));
          }
        }
        body.replaceChildren(text);
        readerActions(panel,item);
        void H?.record('article',item.ref,item.title,item.category,item.countries);
      }catch{
        if(current())body.replaceChildren(el('p','ptd-note','This edition could not load.'),button('Try again',display));
      }
    };

    panel.focus({preventScroll:true});
    await display();
  }
  return {read,open,byRef,labels};
})();
let pastRows=[],pastFailed=false,navDays=[];
const params=new URLSearchParams(location.search);
const requestedStory=params.get('story');
const requestedCountry=str(params.get('country')).toUpperCase();
if(!requestedStory&&byCode.has(requestedCountry))filters.country=requestedCountry;
// Share the public country choice only. Never put a search or personal activity in the address.
function countryAddress(){
  if(lane!=='news'||storyPending)return;
  const url=new URL(location.href);
  if(filters.country)url.searchParams.set('country',filters.country);
  else url.searchParams.delete('country');
  if(url.href!==location.href)try{history.replaceState(history.state,'',url);}catch{}
}
let storyPending=/^[a-f0-9]{24}$/.test(requestedStory||'')?requestedStory:'';
function visitStory(){
  if(!storyPending||lane!=='news'||!pastRows.length||openPanel)return;
  const target=pastRows.find(x=>x.item.id===storyPending);
  storyPending='';
  if(!target)return;
  filters={...defaults,day:target.day};
  const same=newsRows.filter(x=>x.day===target.day);
  limit=Math.max(60,same.indexOf(target)+1);
  all=newsRows;render();
  const link=[...$('rail').querySelectorAll('a.ptd-headline')].find(a=>a.getAttribute('href')===target.url);
  if(link){
    link.click();
    const node=link.closest('.ptd-row');
    if(node)scrollTo({top:Math.max(0,scrollY+node.getBoundingClientRect().top-topHeight()-4),behavior:'instant'});
  }
}
function forgetStory(){
  storyPending='';
  if(!requestedStory)return;
  const url=new URL(location.href);
  if(url.searchParams.has('story')){
    url.searchParams.delete('story');
    history.replaceState(history.state,'',url);
  }
}
function nextPublication(delta){
  if(delta>0)return navDays.find(d=>d<selected);
  for(let i=navDays.length-1;i>=0;i--)if(navDays[i]>selected)return navDays[i];
}
function chooseEdition(day){
  if(!day)return;
  forgetStory();
  const narrowed=filters.query||filters.region||filters.country||filters.subject;
  filters.day=day===today&&(!narrowed||filters.country)?'':day;
  limit=60;
  render();
}

function match(x,ignore=''){
  if(ignore!=='region'&&filters.region&&!x.regions.includes(filters.region))return false;
  if(ignore!=='region'&&ignore!=='country'&&filters.country&&!x.countries.includes(filters.country))return false;
  if(ignore!=='subject'&&filters.subject&&!x.subjects.includes(filters.subject))return false;
  if(filters.query&&!x.search.includes(filters.query.toLocaleLowerCase()))return false;
  return ignore==='day'||!filters.day||x.day===filters.day;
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
// Count only verified videos that match the date and current public filters.
function countryVideos(day){
  const counts=new Map();
  for(const x of videoRows){
    if(x.day!==day||!match(x,'country')||!window.PTDVideo?.eligible(x.item))continue;
    for(const c of new Set(x.countries))counts.set(c,(counts.get(c)||0)+1);
  }
  return counts;
}
const videoCount=n=>n+(n===1?' video':' videos');
function countryVideoButton(){
  const jump=button('',null,'ptd-btn primary');
  jump.hidden=true;jump.id='countryVideoJump';
  jump.style.cssText='display:flex;margin:14px auto 6px;font-size:14px';
  return jump;
}
function offerCountryVideos(){
  const jump=$('countryVideoJump');
  if(!jump||lane!=='news'||!filters.country)return;
  const day=filters.day||today;
  const n=countryVideos(day).get(filters.country)||0;
  jump.hidden=!n;
  jump.textContent=n?'Watch '+videoCount(n)+' · '+byCode.get(filters.country).name:'';
  jump.onclick=()=>{
    if(countryVideos(day).get(filters.country))setLane('videos');
    else jump.hidden=true;
  };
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
      // Only an explicitly selected region should limit the next country choice.
      if(lane==='news'&&(key==='region'||key==='country'))forgetStory();
      $('picker').close();limit=60;render();
    };
    choices.append(b);
  }
  const countryMenu=key==='country'&&lane==='news';
  const choiceDay=filters.day||today;
  add('',unselected[key],countryMenu?found.filter(x=>x.day===choiceDay).length+
    (choiceDay===today?' today':' on this date'):found.length);
  if(key==='country'){
    const options=countries.filter(c=>(!filters.region||c.regions.includes(filters.region))&&
      (!search||normalize([c.name,c.code,c.code==='TR'?'Turkey':c.code==='US'?'USA America':c.code==='GB'?'UK Britain':''].join(' ')).includes(search)));
    const videos=countryMenu?countryVideos(choiceDay):new Map();
    const covered=options.filter(c=>counts.has(c.code)||videos.has(c.code));
    if(lane==='news'){
      const period=choiceDay===today?'Today':nice(choiceDay);
      const onDate=countryCounts(found,choiceDay);
      const sets=[
        [period+' · Country focus',c=>onDate.get(c.code)?.focus],
        [period+' · International coverage',c=>onDate.get(c.code)?.international],
        [period+' · Archive',c=>onDate.get(c.code)?.archive],
        [period+' · Video coverage',c=>videos.get(c.code)],
        ['Earlier coverage',c=>counts.get(c.code)]
      ];
      const shown=new Set();
      for(const [heading,n] of sets){
        const group=covered.filter(c=>!shown.has(c.code)&&n(c));
        if(!group.length)continue;
        choices.append(el('p','',heading));
        for(const c of group){
          shown.add(c.code);
          const count=onDate.get(c.code);
          const label=count?[count.focus&&count.focus+' national',count.international&&count.international+' international',
            count.archive&&count.archive+' archived'].filter(Boolean).join(' · '):videos.has(c.code)?videoCount(videos.get(c.code)):n(c)+' earlier';
          add(c.code,c.name,label);
        }
      }
    }else for(const c of covered)add(c.code,c.name,counts.get(c.code));
    const other=options.filter(c=>!counts.has(c.code)&&!videos.has(c.code));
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
let topSummary=null;
function dateHeader(day){
  selected=day;
  $('dayName').textContent=day===today?'TODAY':new Date(day+'T12:00:00').toLocaleDateString(undefined,{weekday:'long'}).toUpperCase();
  $('dayDate').textContent=nice(day);
  $('returnToday').hidden=day===today;
  $('dayDate').setAttribute('aria-label',nice(day)+'. Jump to a date');
  const i=dates.indexOf(day);
  if(lane==='news'){
    const older=nextPublication(1),newer=nextPublication(-1);
    $('olderDay').disabled=!older;
    $('newerDay').disabled=!newer;
    $('olderDay').title=older?'Previous edition · '+nice(older):'No earlier edition';
    $('newerDay').title=newer?'Next edition · '+nice(newer):'No later edition';
    if(filters.country){
      const rows=active.filter(x=>x.day===day);
      const detail=countryCounts(rows,day).get(filters.country);
      const parts=detail?[detail.focus&&detail.focus+' national',detail.international&&detail.international+' international',
        detail.archive&&detail.archive+' archived'].filter(Boolean):[];
      if(!detail?.focus&&detail?.international&&!detail.archive)parts.unshift('No national brief');
      if(!rows.length)parts.push('No matching articles');
      if(worldFailed||briefFailed)parts.push('Some updates unavailable');
      $('filterStatus').textContent=[byCode.get(filters.country).name,...parts].join(' · ');
    }else if(!filters.day&&!filters.query&&!filters.region&&!filters.subject&&day!==today){
      $('filterStatus').textContent='Earlier edition · '+active.filter(x=>x.day===day).length+' entries';
    }else if(day===today&&topSummary!==null)$('filterStatus').textContent=topSummary;
  }else{
    $('olderDay').disabled=i<0||i>=dates.length-1;
    $('newerDay').disabled=i<=0;
    if(lane==='mine'&&!reading&&filters.day){
      $('olderDay').disabled=historyBusy;$('newerDay').disabled=historyBusy||filters.day>=today;
    }
    $('olderDay').title='Previous date';$('newerDay').title='Next date';
  }
}
function videoRow(x){
  if(x&&window.PTDCatalog.videoTags)x={...x,...window.PTDCatalog.videoTags(x.title,x.category,x.countries)};
  if(!window.PTDVideo?.eligible(x)||!subjects.includes(x.category)||!Array.isArray(x.countries)||!x.countries.every(c=>byCode.has(c)))return null;
  const timestamp=Date.parse(x.published_at);if(!Number.isFinite(timestamp)||timestamp>Date.now()+300000)return null;
  const countries=x.countries,regions=[...new Set(countries.flatMap(c=>byCode.get(c).regions))];
  return {kind:'video',title:x.title,timestamp,day:dayOf(timestamp),url:x.share,search:[x.title,x.channel,x.category,...regions,...countries.map(c=>byCode.get(c).name)].join(' ').toLowerCase(),countries,regions,subjects:[x.category],item:x};
}
function historyRow(x){
  const timestamp=Date.parse(x.created_at);if(!Number.isFinite(timestamp)||!activityLabels[x.kind])return null;
  const countries=(x.countries||[]).filter(c=>byCode.has(c)),regions=[...new Set(countries.flatMap(c=>byCode.get(c).regions))];
  const subjectsHere=subjects.includes(x.category)?[x.category]:[];
  return {kind:x.kind,title:str(x.title),timestamp,day:dayOf(timestamp),url:editions.byRef.get(x.ref)?.url||(x.ref?.startsWith('/')?x.ref:'#'),search:[x.title,x.category,activityLabels[x.kind],...regions,...countries.map(c=>byCode.get(c).name)].join(' ').toLowerCase(),countries,regions,subjects:subjectsHere,history:x};
}
function button(label,fn,cls='ptd-btn'){const b=el('button',cls,label);b.type='button';b.onclick=fn;return b;}
function readerActions(panel,item){
  const actions=el('div','ptd-story-links');
  if(window.PTDStory){
    const ask=el('a','ptd-btn ptd-investigate','✧  Ask COSMOS');
    ask.href=window.PTDStory.link(item);
    ask.setAttribute('aria-label','Ask COSMOS about this '+(item.channel?'video topic':'story'));
    actions.append(ask);
  }
  const note=item.archived?panel.querySelector('.ptd-note')?.textContent:
    item.event_date?'Event on '+item.event_date+' · '+item.place:'';
  const paragraphs=item.archived?[...panel.querySelectorAll('.ptd-edition-text p,.ptd-edition-text h3,.ptd-edition-text li')].map(p=>({text:p.textContent})):item.paragraphs;
  M.mount(actions,{...item,note,paragraphs});
  const link=el('a','ptd-btn','Permanent link');
  link.href=item.share;link.target='_blank';link.rel='noopener';
  actions.append(link);panel.append(actions);
  const host=el('div');panel.append(host);
  openPanel.actions=window.PTDEngagement?.mount(host,item.share,item.title);
  if(!openPanel.actions)host.append(button('Share',()=>window.PTDPublic.share(item.title,'https://ptdtoday.com'+item.share)));
  const related=el('div','ptd-related');
  if(!item.channel)for(const code of (item.countries||[]).slice(0,4)){
    const place=byCode.get(code);
    if(!place)continue;
    const a=el('a','',place.name);a.href='/?country='+code;related.append(a);
  }
  if(related.childElementCount){related.prepend(el('span','','More from'));panel.append(related);}
  const links=el('div','ptd-article-help');
  if(!item.channel){
    const info=el('a','','How we report');info.href='/support.html#coverage';links.append(info);
  }
  const report=el('a','',item.channel?'Report a listing problem':'Request a correction');
  report.href='/support.html?item='+encodeURIComponent(item.share)+'#corrections';
  links.append(report);panel.append(links);
  const nav=el('nav','ptd-story-nav');nav.setAttribute('aria-label','Reading controls');
  const anchor=openPanel.anchor;
  const entries=[...panel.parentElement.querySelectorAll('.ptd-headline')];
  const next=entries[entries.indexOf(anchor)+1];
  nav.append(button('Close story',()=>closeReader(true),'ptd-plain'));
  if(next&&next!==anchor){
    const more=button('Next story  →',()=>next.click(),'ptd-plain');
    more.title=next.querySelector('strong')?.textContent||'';nav.append(more);
  }
  panel.append(nav);
  if(location.hash==='#discussion')requestAnimationFrame(()=>{
    if(panel.isConnected)panel.querySelector('#discussion')?.scrollIntoView({block:'start',behavior:'instant'});
  });
}
function reveal(node){
  if(!node?.isConnected)return;
  const y=scrollY+node.getBoundingClientRect().top-topHeight()-8;
  scrollTo({top:Math.max(0,y),behavior:'instant'});
}
document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||document.querySelector('dialog[open]'))return;
  if(e.key==='/'&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!openPanel&&!e.target.closest?.('textarea,input,[contenteditable]')){
    e.preventDefault();$('readerSearch').click();return;
  }
  if(e.key==='Escape'&&openPanel&&!e.target.closest?.('textarea,input,[contenteditable]')){e.preventDefault();closeReader(true);}
});
let pendingNews=false;
function closeReader(focus=false){if(!openPanel)return;forgetStory();const {panel,anchor,actions}=openPanel;actions?.destroy();openPanel=null;
 if(location.hash==='#discussion'){const u=new URL(location.href);u.hash='';history.replaceState(history.state,'',u);}document.body.classList.remove('ptd-reading-inline');panel.remove();anchor.setAttribute('aria-expanded','false');if(focus&&anchor.isConnected){
   anchor.focus({preventScroll:true});
   const bounds=anchor.getBoundingClientRect();
   if(bounds.top<topHeight()||bounds.bottom>innerHeight)reveal(anchor);
 }
 if(updateDue&&lane==='mine'&&!reading&&!historyBusy)queueMicrotask(()=>{
   if(updateDue&&!openPanel&&lane==='mine'&&!reading)void loadMoments(false,true);
 });
 if(pendingNews)queueMicrotask(()=>{
   if(openPanel||!pendingNews)return;
   pendingNews=false;if(lane!=='news')return;
   const y=scrollY; all=newsRows; render(true);scrollTo(0,y);
   if(focus)[...document.querySelectorAll('.ptd-headline')].find(a=>a.href===anchor.href)?.focus({preventScroll:true});
 });}
// Earlier AI briefs and full articles share the same public feed and permalinks.
function isArticle(item){
  return item?.type==='ai_news'&&item.paragraphs?.length>=4&&
    typeof item.why_it_matters==='string'&&item.why_it_matters.trim()!==''&&
    item.paragraphs.every(p=>p.text.trim())&&
    item.paragraphs.reduce((n,p)=>n+p.text.trim().split(/\s+/).length,0)>=180;
}
function newsLabel(item){
  return W.isBrief(item)?'World brief':isArticle(item)?'AI News':'AI brief';
}
function renderArticle(panel,item){
  const world=W.isBrief(item);
  const stamp=new Date(W.time(item)).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
  panel.append(el('p','ptd-byline','PTD Today · '+(world?'As of ':'')+stamp),
    el('p','ptd-note','Event on '+nice(item.event_date)+' · '+item.place));
  // The first paragraph is also the feed summary. Show it exactly once.
  for(const p of item.paragraphs)panel.append(el('p','',p.text));
  if(item.why_it_matters)panel.append(el('h3','','Why it matters'),el('p','',item.why_it_matters));
  const disclosure=world?'AI-written world brief based on multiple sources.':
    item.evidence==='desk_review_v1'?'AI-written article. A separate AI editor checked each section against independent sources.':
    'AI-written '+(isArticle(item)?'article':'brief')+'. Facts checked against independent accounts by automated review.';
  panel.append(el('p','ptd-note',disclosure));
}
async function openEntry(x,row,a){
 if(openPanel?.anchor===a){closeReader(true);return;}closeReader();
 const panel=el('section','ptd-inline-reader');panel.tabIndex=-1;panel.setAttribute('aria-label',x.title);row.after(panel);openPanel={panel,anchor:a};document.body.classList.add('ptd-reading-inline');a.setAttribute('aria-expanded','true');panel.append(button('Close ×',()=>closeReader(true),'ptd-btn ptd-inline-close'));
 panel.append(el('p','ptd-kicker',x.moment?x.moment.label:x.history?activityLabels[x.kind]:(x.kind==='video'?'VIDEOS':newsLabel(x.item).toUpperCase())+(x.subjects?.[0]?' · '+x.subjects[0]:'')),el('h2','',x.title));
 const item=x.item||editions.byRef.get(x.history?.ref)?.item||[...newsRows,...videoRows].find(v=>v.url===x.url)?.item;
 const current=()=>openPanel?.panel===panel&&panel.isConnected;
 requestAnimationFrame(()=>{if(current())reveal(panel);});
 if(x.moment){
   panel.focus({preventScroll:true});
   return M.open(panel,x.moment,current,path=>videoRows.find(x=>x.url===path)?.item);
 }
 if(item?.archived){
   panel.querySelector('.ptd-kicker').textContent='ARCHIVE · '+editions.labels[item.kind].toUpperCase();
   return editions.open(item,panel,current);
 }
 if(x.history&&['question','discovery'].includes(x.kind)){
   const info=el('p','ptd-note','Loading your private answer…');panel.append(info);try{const result=await H.answer(x.history.ref);if(!current())return;const turns=Array.isArray(result.turns)?result.turns:[];if(!turns.length)throw Error('No saved answer found.');info.textContent='Only you can see this discovery.';for(const turn of turns){if(turn.question)panel.append(el('h3','',turn.question));panel.append(el('p','ptd-private-answer',String(turn.answer||turn.short_answer||'Answer unavailable.')));}}catch(e){if(current())info.textContent=e.message;}return;
 }
 if(x.history&&x.kind==='search'){panel.append(button('Search news again',()=>{setLane('news');filters.query=x.title;render();}));return;}
 if(!item){panel.append(el('p','ptd-note','This publication is not in the current edition. It may have been retired.'));return;}
 if(item.channel){panel.append(el('p','ptd-byline',item.channel+' · YouTube · '+item.category));const host=el('div');panel.append(host);window.PTDVideo.mount(host,item);}
 else renderArticle(panel,item);
 readerActions(panel,item);
 void H?.record(item.channel?'video':'article',item.share,item.title,item.category,item.countries);
 panel.focus({preventScroll:true});
}
function makeHeadline(x,i){
 const r=el('div','ptd-row'+(i%2?' right':''));const a=el('a','ptd-headline');a.href=x.url;a.setAttribute('aria-expanded','false');
 const label=x.moment?x.moment.label:x.item?.archived?editions.labels[x.item.kind]+(x.item.kind==='desk'?'':' · '+x.item.topic):x.history?activityLabels[x.kind]:(x.kind==='video'?'Video':newsLabel(x.item))+' · '+x.subjects[0];
 const detail=x.moment?[clock.format(x.timestamp)]:x.item?.archived?[filters.day?clock.format(x.timestamp):nice(x.day)]:W.isBrief(x.item)?[x.item.place]:[x.history?'Private':x.item?.channel||'PTD Today',clock.format(x.timestamp)];const meta=el('small');meta.append(el('span','ptd-kind',label),document.createTextNode(' · '+detail.join(' · ')));a.append(el('strong','',x.title),meta);r.append(a);
 a.addEventListener('click',e=>{if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();void openEntry(x,r,a);});
 if(x.history)r.append(button('Remove',async()=>{try{await H.change({action:'delete',id:x.history.id});await loadHistory();}catch(e){historyError=e.message;showHistoryTools();}},'ptd-history-delete'));
 return r;
}
function showHistoryTools(){const host=$('historyTools');host.hidden=lane!=='mine';host.replaceChildren();if(lane!=='mine')return;
 if(H?.available()&&M.token())host.append(button(reading?'Back to Moments':'Reading history',()=>{
   reading=!reading;filters={...defaults};limit=60;loadHistory();
 }));
 if(!reading)return momentTools(host);
 if(!H.token()){const a=el('a','','Sign in to use My Timeline');a.href='/cosmos-next.html?ptd=signin';host.append(a);return;}
 host.append(el('p','',historyError|| (historyBusy?'Loading private activity…':historyEnabled?'Private · Recording is on':'Private · Recording is off. Enable it to save future reading and questions.')));
 if(historyBusy||historyError){if(historyError)host.append(button('Try again',()=>loadHistory()));return;}
 host.append(button(historyEnabled?'Pause recording':'Enable private history',async()=>{try{await H.change({action:'settings',enabled:!historyEnabled});await loadHistory();}catch(e){historyError=e.message;showHistoryTools();}}));
 const privacy=el('a','','History privacy');privacy.href='/history-privacy.html';host.append(privacy);
 host.append(button('Clear history',async()=>{if(!confirm('Delete all activity history and pause recording? Original COSMOS questions and public comments are not deleted.'))return;try{await H.change({action:'clear'});await loadHistory();}catch(e){historyError=e.message;showHistoryTools();}}));
 if(historyMore)host.append(button('Load older activity',()=>loadHistory(true)));
}
async function loadHistory(more=false){if(!reading)return loadMoments(more);const seq=++historySeq,t=H.token();historyBusy=!!t;historyError='';if(!more){historyItems=[];myRows=[];historyMore=false;historyEnabled=false;}if(lane==='mine'){all=myRows;render();}if(!t){historyBusy=false;showHistoryTools();return;}
 try{const last=more?historyItems.at(-1):null;const x=await H.list({...(last?{before:last.created_at,before_id:last.id}:{}),...(filters.query?{q:filters.query}:{})});if(seq!==historySeq||t!==H.token())return;historyItems=more?[...historyItems,...x.items]:x.items;historyMore=x.more===true;historyEnabled=x.enabled===true;myRows=historyItems.map(historyRow).filter(Boolean);}catch(e){if(seq!==historySeq)return;historyError=e.message;}finally{if(seq===historySeq){historyBusy=false;if(lane==='mine'){all=myRows;render();}}}
}
function setLane(value){
  if(!['news','videos','mine'].includes(value))return;
  closeReader();
  if(value==='mine'&&lane!=='mine'){publicFilters={...filters};filters={...mineFilters};}
  else if(lane==='mine'&&value!=='mine'){
    historySeq++;mineFilters=reading?{...defaults}:{...filters};filters={...(publicFilters||defaults)};
    reading=false;myRows=[];historyItems=[];historyError='';historyBusy=false;
  }
  lane=value;limit=60;
  const address=new URL(location.href);
  if(lane==='mine'){
    address.search='?view=mine';address.hash='';storyPending='';ready=true;
  }else if(address.searchParams.get('view')==='mine')address.searchParams.delete('view');
  if(location.href!==address.href)history.replaceState(null,'',address);
  document.querySelectorAll('[data-lane]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.lane===lane)));
  document.body.classList.toggle('ptd-mine',lane==='mine');
  $('readerSearch').setAttribute('aria-label',lane==='mine'?'Search My Timeline':'Search news and dates');
  $('search').placeholder=lane==='mine'?'Search your Moments':'Search the timeline';
  all=lane==='news'?newsRows:lane==='videos'?videoRows:myRows;
  if(lane==='mine')void loadHistory();
  else render();
}
function momentRow(m){
  const ref=m.path||M.openLink(m.id);
  const published=m.path&&(newsRows.find(x=>x.url===ref)||videoRows.find(x=>x.url===ref)||pastRows.find(x=>x.url===ref));
  const title=published?.title||m.title;
  return {title,kind:m.kind,timestamp:m.timestamp,day:dayOf(m.timestamp),moment:m,url:ref,
    search:[title,m.label,m.preview].join(' ').toLocaleLowerCase(),countries:[],regions:[],subjects:[]};
}
function momentTools(host){
  function action(label,url){const a=el('a','ptd-btn',label);a.href=url;host.append(a);}
  if(!M.token()||signInNeeded){
    host.append(el('p','',signInNeeded?'Your session has expired.':'Keep stories, videos and COSMOS answers together.'));
    action('Sign in to My Timeline',M.signIn(M.mine));return;
  }
  action('+ New Moment','/cosmos-next.html?ptd=create');
  action('Add video','/cosmos-next.html?ptd=video');
  const refresh=button('Refresh',()=>loadHistory());refresh.disabled=historyBusy;host.append(refresh);
  if(historyError)host.append(el('p','',historyError));
}
function emptyMine(){
  if(historyBusy)return 'Loading Moments…';
  if(!M.token()||signInNeeded)return 'Your Moments are visible after sign-in.';
  if(historyError)return 'Tap Refresh to try again.';
  if(reading)return active.length?'Earlier activity appears below.':'No reading activity yet.';
  if(active.length)return 'No Moments today. Your earlier Moments are below.';
  return 'Open any story or video and choose “Add as Moment”. COSMOS answers appear here automatically.';
}
async function loadMoments(more=false,quiet=false){
  const seq=++historySeq,session=M.token();
  signInNeeded=false;historyError='';historyBusy=!!session;updateDue=false;
  today=dayOf(Date.now());
  if(!more&&!quiet){cursor=null;myRows=[];all=[];render();}
  else showHistoryTools();
  if(!session){historyBusy=false;all=myRows=[];render();return;}
  try{
    const page=await M.list({cursor:more?cursor:null,day:filters.day},session);
    if(seq!==historySeq||session!==M.token()||lane!=='mine'||reading)return;
    if(quiet&&openPanel)return;
    M.index(page.items);
    const rows=page.items.map(momentRow);
    // Keep older pages when a new Moment arrives while reading in another tab.
    const previous=more?myRows:quiet&&myRows.length>48&&page.more?
      myRows.filter(x=>x.timestamp<=Date.parse(page.more.date)):[];
    const distinct=new Map([...previous,...rows].map(x=>[x.moment.id,x]));
    myRows=[...distinct.values()].sort((a,b)=>b.timestamp-a.timestamp);
    if(!quiet||!previous.length)cursor=page.more;
    if(more)limit=Math.max(limit,myRows.length);
  }catch(e){
    if(seq!==historySeq||session!==M.token())return;
    signInNeeded=e.status===401;
    if(signInNeeded){myRows=[];cursor=null;}
    historyError='Could not load your Moments. Check your connection and refresh.';
  }finally{
    if(seq===historySeq&&session===M.token()&&lane==='mine'&&!reading){
      historyBusy=false;all=myRows;
      if(!openPanel)render(more||quiet&&!!scrollY);else showHistoryTools();
      if(updateDue&&!openPanel)void loadMoments(false,true);
    }
  }
}
function reset(){
  filters={...defaults};limit=60;render();if(lane==='mine')void loadHistory();
}
// A plain visit starts at Global. An explicit country link takes priority
// over an unrelated saved view.
const returnKey='ptd-timeline-return-v4';
$('rail').addEventListener('click',event=>{
  const a=event.target.closest('a.ptd-headline');
  if(!a||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  if(lane==='mine')return;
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
  if(!saved||saved.lane!=='news'||!saved.filters)return 0;
  if(byCode.has(requestedCountry)&&requestedCountry!==saved.filters.country)return 0;
  const f=saved.filters;
  if((f.region&&!regions.includes(f.region))||(f.country&&!byCode.has(f.country))||
    (f.subject&&!subjects.includes(f.subject))||(f.day&&!/^\d{4}-\d{2}-\d{2}$/.test(f.day)))return 0;
  filters={region:str(f.region),country:str(f.country),subject:str(f.subject),query:str(f.query),day:str(f.day)};
  limit=Number.isInteger(saved.limit)?Math.max(60,Math.min(saved.limit,all.length)):60;
  return Number.isFinite(saved.y)?Math.max(0,saved.y):0;
}
function render(keep=false){
  selectorLabels();showHistoryTools();
  if(!ready)return;closeReader();
  active=all.filter(x=>match(x));
  const local=lane==='news'&&filters.country?byCode.get(filters.country):null;
  if(local)active=countryEdition(active,local.code);
  countryAddress();
  const rail=$('rail');rail.replaceChildren();groups.clear();
  rail.setAttribute('aria-label',local?local.name+' news timeline':
    lane==='news'?'Global news timeline':lane==='videos'?'Videos':'My timeline');
  const isFiltered=Object.values(filters).some(Boolean);
  const front=lane==='news'&&!isFiltered;
  const current=front?active.filter(x=>x.day===today&&!x.item.archived):[];
  navDays=lane==='news'?[...new Set([today,...all.filter(x=>match(x,'day')).map(x=>x.day)])].sort().reverse():[];
  if(current.length>1){
    const lookup=new Map(current.map(x=>[x.url,x]));
    const top=W.diverse(current.map(x=>x.item)).map(item=>lookup.get(item.share));
    active=[...top,...active.filter(x=>x.day!==today||x.item.archived)];
  }
  dates=[...new Set(active.map(x=>x.day))];
  const showToday=(!isFiltered||(local&&!filters.day))&&dates[0]!==today;
  if(lane==='news'&&pastFailed){
    const warning=el('div','ptd-empty ptd-empty-today','Earlier editions could not load. ');
    warning.append(button('Retry',()=>refresh(),'ptd-plain'));
    rail.append(warning);
  }
  if(showToday)dates.unshift(today);
  function section(day){
    const s=el('section','ptd-day');s.dataset.day=day;
    if(day!==today&&!(lane==='news'&&filters.day))s.append(el('h2','ptd-day-label',nice(day)));
    groups.set(day,s);rail.append(s);return s;
  }
  if(showToday&&local){
    const box=el('div','ptd-empty ptd-empty-today',worldFailed||briefFailed?'Some updates could not load.':
      'No matching articles for '+local.name+' today.');
    box.append(countryVideoButton());
    if(active.length)box.append(button('Latest coverage · '+nice(active[0].day),()=>chooseEdition(active[0].day),'ptd-plain'));
    else box.append(button('All news',reset,'ptd-plain'));
    section(today).append(box);
  }else if(showToday){
    const message=lane==='mine'?emptyMine():lane==='videos'?
      (videoFailed&&!active.length?'Video verification unavailable.':active.length?'No new videos today. Earlier videos appear below.':'Eligible videos will appear after verification.'):
      (worldFailed?'Unable to load today’s news. Please try again shortly.':
      'No verified news yet today.'+(active.length?' Earlier editions appear below.':''));
    section(today).append(el('p','ptd-empty ptd-empty-today',message));
  }
  let position=0,lastKind='';
  for(const x of active.slice(0,limit)){
    if(!groups.has(x.day)){section(x.day);position=0;lastKind='';}
    if(local&&countryGroup(x)!==lastKind){
      lastKind=countryGroup(x);
      const heading={focus:'Country focus · '+local.name,international:'International coverage',archive:'From the archive'}[lastKind];
      if(lastKind!=='archive'||position)groups.get(x.day).append(el('h3','ptd-day-label',heading));
    }
    groups.get(x.day).append(makeHeadline(x,position++));
  }
  if(!dates.length){
    const text=lane==='mine'&&historyBusy?'Loading Moments…':lane==='news'&&filters.day?'No matching stories on '+nice(filters.day)+'. Use the arrows to visit another edition.':'No matching entries for these filters.';
    const box=el('div','ptd-empty',text);
    if(local)box.append(countryVideoButton());
    const b=el('button','ptd-plain','Clear filters');b.type='button';b.onclick=reset;box.append(b);
    rail.append(box);
  }
  if(active.length>limit){
    const b=el('button','ptd-btn',lane==='news'&&filters.day?'More from this date':'Load older entries');b.type='button';
    b.onclick=()=>{const y=scrollY;limit+=60;render(true);scrollTo(0,y);};
    const more=el('div','ptd-more');more.append(b);rail.append(more);
  }
  if(lane==='mine'&&!reading&&cursor&&active.length<=limit&&!signInNeeded){
    const box=el('div','ptd-more');
    const more=button(historyBusy?'Loading…':'Load older Moments',()=>loadMoments(true));
    more.disabled=historyBusy;box.append(more);rail.append(box);
  }
  const reach=new Set(current.map(x=>x.regions[0]).filter(Boolean)).size;
  const savedToday=front?active.filter(x=>x.day===today&&x.item.archived).length:0;
  const briefs=current.filter(x=>W.isBrief(x.item)).length;
  const articles=current.filter(x=>isArticle(x.item)).length;
  const short=current.length-briefs-articles;
  const updated=current.length?Math.max(...current.map(x=>x.timestamp)):0;
  const summary=front&&current.length ? [!worldFailed&&articles&&articles+(articles===1?' AI News article':' AI News articles'),
    !worldFailed&&short&&short+(short===1?' AI brief':' AI briefs'),
    briefs&&briefs+(briefs===1?' World Brief':' World Briefs'),reach>1&&reach+' regions',
    savedToday&&savedToday+' archived',updated&&'Updated '+clock.format(updated)].filter(Boolean).join(' · ') : '';
  const status=[lane==='mine'&&!reading&&M.token()&&!signInNeeded&&(!isFiltered||historyBusy)?
    (historyBusy?'Loading My Timeline…':active.length+' '+(active.length===1?'Moment':'Moments')+(cursor?' · More below':'')):'',summary,filters.query,lane!=='news'&&filters.day?nice(filters.day):'',
    isFiltered?active.length+(active.length===1?' entry':' entries'):'',
    lane==='news'&&worldFailed&&active.length?'Live updates unavailable':'',lane==='news'&&briefFailed&&active.length?'Briefing unavailable':'',
    lane==='videos'&&videoFailed&&active.length?'Showing previously verified videos':''];
  topSummary=status.filter(Boolean).join(' · ');
  $('filterStatus').textContent=topSummary;
  if(!keep){scrollTo({top:0,behavior:'instant'});dateHeader(dates[0]||filters.day||today);}
  else dateHeader(selected);
  offerCountryVideos();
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
  if(lane==='news'){chooseEdition(nextPublication(delta));return;}
  if(lane==='mine'&&!reading&&filters.day){
    const move=new Date(filters.day+'T12:00:00');move.setDate(move.getDate()-delta);
    filters.day=dayOf(move);limit=60;void loadHistory();return;
  }
  const i=dates.indexOf(selected);
  if(i>=0&&dates[i+delta])go(dates[i+delta]);
}
$('olderDay').onclick=()=>dateMove(1);
$('newerDay').onclick=()=>dateMove(-1);
$('returnToday').onclick=()=>$('goToday').click();
$('oneTouch').onclick=()=>$('oneTouchMenu').showModal();
document.querySelectorAll('.ptd-dialog').forEach(d=>{
  d.querySelector('[data-close]').onclick=()=>d.close();
  d.addEventListener('click',e=>{if(e.target===d)d.close();});
});
$('goToday').onclick=()=>{$('oneTouchMenu').close();forgetStory();if(lane==='news'){if(filters.country)chooseEdition(today);else reset();return;}filters.day='';limit=60;if(lane==='mine')void loadHistory();else render();};
$('shareHome').onclick=()=>{
  $('oneTouchMenu').close();
  const c=lane==='news'&&byCode.get(filters.country);
  if(c)window.PTDPublic.share('PTD Today · '+c.name,'https://ptdtoday.com/?country='+c.code);
  else window.PTDPublic.share('PTD Today — AI-powered global news and intelligence','https://ptdtoday.com/');
};

document.querySelectorAll('[data-lane]').forEach(b=>b.onclick=()=>setLane(b.dataset.lane));
$('goHistory').onclick=()=>{$('oneTouchMenu').close();setLane('mine');};
$('openFilters').onclick=()=>{
  $('oneTouchMenu').close();$('search').value=filters.query;$('dateFilter').value=filters.day;
  $('dateFilter').max=today;$('filterDialog').showModal();
};
$('readerSearch').onclick=()=>{$('openFilters').onclick();$('search').focus();};
const calendar=$('dayDate');
calendar.title='Jump to a date';
calendar.setAttribute('role','button');
calendar.setAttribute('aria-label','Jump to a date');
calendar.setAttribute('tabindex','0');
calendar.setAttribute('aria-haspopup','dialog');
calendar.style.cursor='pointer';
calendar.style.textDecoration='underline dotted #777';
calendar.style.textUnderlineOffset='4px';
calendar.style.fontSize='14px';
$('dayName').style.cursor='pointer';
$('dayName').onclick=()=>calendar.click();
calendar.onclick=()=>{
  $('openFilters').onclick();
  $('dateFilter').value=selected;
  $('dateFilter').focus();
  try{$('dateFilter').showPicker?.();}catch{}
};
calendar.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();calendar.click();}};
$('filterForm').onsubmit=e=>{
  e.preventDefault();
  filters.query=$('search').value.trim();filters.day=$('dateFilter').value;if(filters.query&&lane!=='mine')void H?.record('search','',filters.query,filters.subject,filters.country?[filters.country]:[]);
  $('filterDialog').close();limit=60;render();if(lane==='mine')void loadHistory();
};
$('resetFilters').onclick=()=>{$('filterDialog').close();reset();};
$('clearAll').onclick=reset;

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
// Check again when the tab regains focus and at most once every five minutes
// while visible. The immutable index stays in memory. Keep reader position.
let loading=false,lastCheck=0;
async function refresh(){
  if(loading||openPanel)return;
  loading=true;
  const beforePastError=pastFailed;const beforeVideoError=videoFailed;const before=all.map(x=>x.url+'|'+x.title).join(';'), oldDay=today, hadError=worldFailed,hadBriefError=briefFailed;
  const anchor=[...document.querySelectorAll('.ptd-headline')].find(a=>a.getBoundingClientRect().top>=topHeight());
  const offset=anchor?.getBoundingClientRect().top;
  const getFeed=path=>fetch(path,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(10000)}).catch(()=>null);
  const videoRequest=getFeed('/data/ptd-videos.json');
  const checkedAt=Date.now();
  let initialY=0;
  function updateNews(){
    // Retain every distinct publication from earlier dates, even if today's
    // feed has a similar headline on the same event.
    const nowDay=dayOf(Date.now());
    const latest=W.merge(live,desk).map(aiNews).filter(Boolean);
    const used=new Set(latest.map(x=>x.url));
    for(const item of desk){
      if(dayOf(W.time(item))<nowDay&&!used.has(item.share)){
        const row=aiNews(item);if(row)latest.push(row);
      }
    }
    const liveIds=new Set(latest.map(r=>r.item.id));
    newsRows=[...latest,...pastRows.filter(row=>!liveIds.has(row.item.id))].sort((a,b)=>b.timestamp-a.timestamp);
    if(!ready&&lane==='news'&&newsRows.length){
      today=dayOf(Date.now()); all=newsRows; initialY=restore(); ready=true; render();
      if(initialY)scrollTo(0,initialY);
    }
  }
  // An unavailable source or a slow video refresh must not hide other current reports.
  const feeds=[
    W.read(false,checkedAt).then(items=>{live=items;worldFailed=false;updateNews();},()=>{worldFailed=true;}),
    W.read(true,checkedAt,ready).then(items=>{desk=items;briefFailed=false;updateNews();},()=>{briefFailed=true;}),
    editions.read().then(items=>{pastRows=items;pastFailed=false;updateNews();},()=>{pastFailed=true;})
  ];
  const opening=!ready;
  await Promise.all(feeds);
  if(opening&&lane==='news'){
    all=newsRows;
    if(!ready)initialY=restore();
    ready=true;today=dayOf(Date.now());
    if(!openPanel){
      const y=scrollY||initialY;
      render(y>40);if(y)scrollTo(0,y);
    }else pendingNews=true;
  }
  if(storyPending&&lane==='news'&&pastRows.length)visitStory();
  try{
    const r=await videoRequest;
    if(!r?.ok)throw Error();
    const d=await r.json();
    if(d.version!==1||d.public_only!==true||!Array.isArray(d.items))throw Error();
    const rows=d.items.map(videoRow).filter(Boolean);
    if(!rows.length||rows.length!==d.items.length)throw Error();
    videoRows=rows.sort((a,b)=>b.timestamp-a.timestamp);
    videoFailed=false;
  }catch{
    // Never extend a video's verification lifetime during an outage.
    videoRows=videoRows.filter(row=>window.PTDVideo?.eligible(row.item));
    videoFailed=true;
  }
  loading=false;lastCheck=Date.now();
  // Video verification can finish after news and the archive have rendered.
  if(lane==='news'){
    offerCountryVideos();
    if(editing==='country'&&$('picker').open)displayChoices();
  }
  if(lane==='mine'&&ready){today=dayOf(Date.now());return;}all=lane==='mine'?myRows:lane==='videos'?videoRows:newsRows;
  today=dayOf(Date.now());
  if(ready&&beforePastError===pastFailed&&oldDay===today&&worldFailed===hadError&&briefFailed===hadBriefError&&videoFailed===beforeVideoError&&before===all.map(x=>x.url+'|'+x.title).join(';'))return;
  if(openPanel){if(lane==='news')pendingNews=true;return;}
  if(opening&&lane==='news')return;
  const first=!ready,y=first?restore():scrollY;
  ready=true;render(!first&&y>40);
  if(first&&y)scrollTo(0,y);
  if(!first&&y>40&&anchor){
    const same=[...document.querySelectorAll('.ptd-headline')].find(a=>a.href===anchor.href);
    if(same)scrollBy(0,same.getBoundingClientRect().top-offset);
  }
}
addEventListener('ptd-moments-updated',()=>{
  if(lane!=='mine'||reading||!M.token())return;
  if(historyBusy||openPanel){updateDue=true;return;}
  void loadMoments(false,true);
});
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden){if(lane==='mine'){if(!openPanel&&!historyBusy&&!reading)void loadMoments(false,true);}else if(Date.now()-lastCheck>60000||today!==dayOf(Date.now()))refresh();}
});
addEventListener('pageshow',event=>{if(event.persisted){if(lane==='mine')void loadHistory();else refresh();}});
addEventListener('ptd-account-changed',()=>{
  historySeq++;myRows=[];historyItems=[];reading=false;updateDue=false;mineFilters={...defaults};cursor=null;
  if(lane==='mine'){
    closeReader();filters={...defaults};all=[];$('search').value='';render();void loadHistory();
  }
});
setInterval(()=>{if(!document.hidden&&(Date.now()-lastCheck>=295000||today!==dayOf(Date.now())))refresh();},60000);
const initial=refresh();
if(params.get('view')==='mine'&&!requestedStory)setLane('mine');
if(H)void H.ready.then(ok=>{if(ok&&lane==='mine')showHistoryTools();});
})();
