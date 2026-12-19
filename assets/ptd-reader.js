(()=>{'use strict';
const {el,external,share}=window.PTDPublic,host=document.getElementById('reader');
const p=new URLSearchParams(location.search);const u=external(p.get('u'));const id=p.get('id')||'';
async function read(path){try{const r=await fetch(path,{credentials:'omit',cache:'no-cache'});return r.ok?await r.json():null}catch{return null}}
const list=d=>Array.isArray(d)?d:Array.isArray(d?.items)?d.items:[];
function unavailable(){host.replaceChildren(el('h1','','Article unavailable'),el('p','','This article is no longer in the available public feed. Return to the timeline to find other published entries.'));const a=el('a','ptd-btn','Back to timeline');a.href='/';host.append(a);}
(async()=>{const [recent,week,archive,short]=await Promise.all([read('/data/news.json'),read('/data/7d.json'),read('/data/news_archive.json'),read('/data/shortlinks.json')]);const links=Object.entries(short||{}).map(([sid,v])=>({...v,sid}));const items=[...links,...list(recent),...list(week),...list(archive)];const x=items.find(x=>(id&&x.sid===id)||(u&&external(x.url)?.href===u.href));if(!x||!external(x.url))return unavailable();
 const sid=x.sid||links.find(y=>external(y.url)?.href===external(x.url)?.href)?.sid;
 const canonical=sid&&/^[A-Za-z0-9_-]+$/.test(sid)?'https://ptdtoday.com/s/'+sid+'/':'https://ptdtoday.com/article.html?u='+encodeURIComponent(x.url);
 document.title=x.title+' — PTD Today';host.replaceChildren();
 host.append(el('div','ptd-meta',[x.publisher,x.category,x.published&&new Date(x.published).toLocaleString()].filter(Boolean).join(' · ')),el('h1','',x.title));
 const actions=el('div','ptd-actions'),b=el('button','ptd-btn primary','Share article');b.onclick=()=>share(x.title,canonical);const original=el('a','ptd-btn','Open original source ↗');original.href=x.url;original.rel='noopener noreferrer';original.target='_blank';actions.append(b,original);host.append(actions);
 if(x.type==='video'&&/^[A-Za-z0-9_-]{11}$/.test(x.videoId||'')){const iframe=el('iframe');iframe.src='https://www.youtube-nocookie.com/embed/'+x.videoId;iframe.title=x.title;iframe.allowFullscreen=true;iframe.loading='lazy';host.append(iframe);}else {const img=el('img');img.src='/assets/ptd-share-v3.png';img.alt='PTD Today branded illustration';img.loading='lazy';host.append(img);}
 if(typeof x.summary==='string'&&x.summary)host.append(el('p','',x.summary));host.append(el('p','','Read the complete original report at the source above. PTD Today links to the publisher.'));
})().catch(unavailable);
})();
