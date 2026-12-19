/* Public timeline. Existing source and article URLs remain authoritative. */
(()=>{'use strict';
const $=id=>document.getElementById(id), {el,external}=window.PTDPublic;
const params=new URLSearchParams(location.search);
// Retain historical shared journeys and the old intelligence deep-link routes.
if(['summary','map','outlook','focus','country'].some(k=>params.has(k))){location.replace('/intelligence.html'+location.search+location.hash);return;}
if(/^#[A-Za-z0-9_-]{5,160}$/.test(location.hash)){location.replace('/cosmos-original-home.html'+location.hash);return;}
const dayOf=value=>{const d=new Date(value);return Number.isFinite(+d)?[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'):''};
const today=dayOf(Date.now());
const nice=value=>new Date(value+'T12:00:00').toLocaleDateString(undefined,{month:'long',day:'numeric',year:'numeric'});
const clock=value=>new Date(value).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
const list=d=>Array.isArray(d)?d:Array.isArray(d?.items)?d.items:[];
const samePath=(value,pattern)=>{const u=external(value);return u&&(u.origin===location.origin||u.hostname==='ptdtoday.com')&&!u.search&&!u.hash&&pattern.test(u.pathname)?u.pathname:''};
const dateOK=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&Date.parse(value)<=Date.now()+86400000;
const str=v=>typeof v==='string'?v.trim():'';
let newsLinks={},all=[],active=[],lane='all',limit=60,selected=today,failed=0,filters={query:'',region:'',country:'',subject:'',day:''};
const groups=new Map();
async function read(path){try{const r=await fetch(path,{cache:'no-cache',credentials:'omit'});if(!r.ok)throw Error();return await r.json()}catch{failed++;return null}}
function row(raw,type,date,url,extra={}){
 const title=str(raw.title||raw.question);if(!title||!dateOK(date)||!url)return null;
 return {title,type,date,url,category:str(raw.category)|| (type==='media'?'Video':'General'),region:str(raw.region),countries:Array.isArray(raw.countries)?raw.countries.filter(x=>typeof x==='string'):[],publisher:str(raw.publisher||raw.channel),summary:str(raw.summary||raw.short_answer||raw.lede||raw.ai?.summary),...extra};
}
function sourceNews(x){const u=external(x.url);if(!u)return null;const share=samePath(x.share||newsLinks[x.url]?.share|| (x.sid?'/s/'+x.sid+'/':''),/^\/s\/[A-Za-z0-9_-]+\/(?:index\.html)?$/);
 return row(x,x.type==='video'?'media':'news',x.published,share||'/article.html?u='+encodeURIComponent(u.href),{source:u.href});}
function scenario(x){const id=str(x.development_id||x.id);if(!/^dev_[A-Za-z0-9_-]+$/.test(id))return null;return row(x,'intelligence',x.created_at,'/articles/'+id+'.html');}
function video(x){const id=str(x.id);if(!/^[A-Za-z0-9_-]+$/.test(id))return null;return row(x,'media',x.published_at,'/media/'+id+'.html',{source:external(x.url)?.href});}
function question(x,source){if(x.visibility!=='public'||x.type!=='cosmos_editorial_question'||x.source!==source)return null;const path=samePath(x.url||x.public_url,/^\/q\/(?:trends\/global-|realqa-)[a-z0-9-]+\.html$/);return row(x,'questions',x.published_at,path);}
const kinds={news:'News',media:'Video',intelligence:'AI scenario',questions:'COSMOS Q&A'};
function unique(items){const map=new Map();for(const x of items.filter(Boolean)){const key=x.source||x.url;if(!map.has(key))map.set(key,x);}return [...map.values()].sort((a,b)=>Date.parse(b.date)-Date.parse(a.date))}
function match(x){return (lane==='all'?(x.type==='news'||x.type==='intelligence'):x.type===lane)&&(!filters.region||x.region===filters.region)&&(!filters.country||x.countries.includes(filters.country))&&(!filters.subject||x.category===filters.subject)&&(!filters.query||[x.title,x.publisher,x.category,x.region,x.summary,...x.countries].join(' ').toLowerCase().includes(filters.query.toLowerCase()))&&(!filters.day||dayOf(x.date)<=filters.day);}
function optionList(id,values,value){const select=$(id);select.replaceChildren(new Option('All '+(id==='subject'?'subjects':id==='country'?'countries':'regions'),''));for(const v of [...new Set(values.filter(Boolean))].sort())select.add(new Option(v,v));if(value&&!Array.from(select.options).some(o=>o.value===value))select.add(new Option(value,value));select.value=value;}
function updateOptions(){optionList('region',all.map(x=>x.region),filters.region);optionList('country',all.flatMap(x=>x.countries),filters.country);optionList('subject',all.map(x=>x.category),filters.subject);}
function dateHeader(day){selected=day;$('dayName').textContent=day===today?'TODAY':new Date(day+'T12:00:00').toLocaleDateString(undefined,{weekday:'long'}).toUpperCase();$('dayDate').textContent=nice(day);const dates=[today,...new Set(active.map(x=>dayOf(x.date)))].filter((x,i,a)=>a.indexOf(x)===i).sort().reverse();const i=dates.indexOf(day);$('olderDay').disabled=i<0||i>=dates.length-1;$('newerDay').disabled=i<=0;}
function render({keep=false}={}){
 active=all.filter(match);groups.clear();const rail=$('rail');rail.replaceChildren();const dates=[];
 let subset=active.slice(0,limit);if(!filters.day&&!filters.query&&!filters.region&&!filters.country&&!filters.subject&&(!subset.length||dayOf(subset[0].date)!==today))dates.push(today);
 for(const item of subset){const d=dayOf(item.date);if(!dates.includes(d))dates.push(d);}
 for(const d of dates){const sec=el('section','ptd-day');sec.dataset.day=d;if(d!==today)sec.append(el('h2','ptd-day-label',nice(d)));const items=subset.filter(x=>dayOf(x.date)===d);if(!items.length)sec.append(el('p','ptd-empty ptd-empty-today',failed>=8?'Unable to load the public timeline. Please retry.':'No entries published today. Latest available entries below.'));
 for(const [i,x] of items.entries()){const r=el('div','ptd-row'+(i%2?' right':''));const a=el('a','ptd-headline');a.href=x.url;const title=el('strong','',x.title);const meta=el('small');meta.append(el('span','ptd-kind',kinds[x.type]),document.createTextNode(' · '+[x.publisher||x.region||x.category,clock(x.date)].filter(Boolean).join(' · ')));a.append(title,meta);r.append(a,el('span','ptd-node'));sec.append(r);}groups.set(d,sec);rail.append(sec);}
 if(!dates.length)rail.append(el('p','ptd-empty',failed?'No matching entries. Some feeds could not load.':'No matching entries. Clear filters from OneTouch.'));
 if(active.length>limit){const b=el('button','ptd-btn','Load older entries');b.onclick=()=>{const y=scrollY;limit+=60;render({keep:true});scrollTo(0,y)};const box=el('div','ptd-more');box.append(b);rail.append(box);}
 const f=[filters.query,filters.region,filters.country,filters.subject,filters.day?'Through '+nice(filters.day):''].filter(Boolean);
 $('filterStatus').textContent=(f.length?f.join(' · ')+' · '+active.length+' entries':'')+(failed?' · Some feeds unavailable':'');
 document.querySelectorAll('[data-lane]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.lane===lane)));
 if(!keep){scrollTo(0,0);dateHeader(dates[0]||filters.day||today);}else dateHeader(selected);
}
function go(day){const i=active.findIndex(x=>dayOf(x.date)===day);if(i>=limit){limit=i+60;render({keep:true});}const sec=groups.get(day);if(sec){scrollTo({top:day===today?0:sec.getBoundingClientRect().top+scrollY-(document.querySelector('.ptd-top-shell')?.offsetHeight||180),behavior:'auto'});dateHeader(day);}else dateHeader(day);}
function dateMove(delta){const ds=[today,...new Set(active.map(x=>dayOf(x.date)))].filter((x,i,a)=>a.indexOf(x)===i).sort().reverse();const i=ds.indexOf(selected);if(ds[i+delta])go(ds[i+delta]);}
$('olderDay').onclick=()=>dateMove(1);$('newerDay').onclick=()=>dateMove(-1);
$('oneTouch').onclick=()=>$('oneTouchMenu').showModal();document.querySelectorAll('.ptd-dialog').forEach(d=>{d.querySelector('[data-close]').onclick=()=>d.close();d.addEventListener('click',e=>{if(e.target===d)d.close()});});
$('goToday').onclick=()=>{$('oneTouchMenu').close();filters.day='';limit=60;render();go(today)};
$('openFilters').onclick=()=>{$('oneTouchMenu').close();$('search').value=filters.query;$('dateFilter').value=filters.day;updateOptions();$('filterDialog').showModal()};
$('filterForm').onsubmit=e=>{e.preventDefault();filters={query:$('search').value.trim(),region:$('region').value,country:$('country').value,subject:$('subject').value,day:$('dateFilter').value};limit=60;$('filterDialog').close();render()};
$('resetFilters').onclick=()=>{filters={query:'',region:'',country:'',subject:'',day:''};$('filterDialog').close();limit=60;render()};
document.querySelectorAll('[data-lane]').forEach(b=>b.onclick=()=>{lane=b.dataset.lane;limit=60;render()});
let raf=0;addEventListener('scroll',()=>{if(raf)return;raf=requestAnimationFrame(()=>{raf=0;let chosen=null;const threshold=(document.querySelector('.ptd-top-shell')?.offsetHeight||180)+14;for(const [day,sec] of groups){if(sec.getBoundingClientRect().top<=threshold)chosen=day;else break;}if(chosen&&chosen!==selected)dateHeader(chosen);})},{passive:true});
(async()=>{const [recent,week,archive,brief,media,editorial,qa,history,links]=await Promise.all([read('/data/news.json'),read('/data/7d.json'),read('/data/news_archive.json'),read('/briefs/daily-ai.json'),read('/data/media.json'),read('/data/cosmos-public-timeline.json'),read('/data/cosmos-openai-qa-timeline.json'),read('/data/ptd-timeline-history.json'),read('/data/ptd-news-links.json')]);
 newsLinks=links||{};
 all=unique([...list(brief).map(scenario),...list(qa).filter(()=>qa?.public_only===true).map(x=>question(x,'openai_verified_stackexchange')),...list(editorial).filter(()=>editorial?.public_only===true).map(x=>question(x,'ptdtoday_approved')),...list(media).map(video),...list(recent).map(sourceNews),...list(week).map(sourceNews),...list(archive).map(sourceNews),...list(history).map(scenario)]);
 updateOptions();render();})();
})();
