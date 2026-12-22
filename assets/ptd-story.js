/* URLs contain only public story keys. Resolve from PTD feeds, never from pasted article text. */
(()=>{
  'use strict';
  const archiveHash='03e2cc002794651c3b3a2c0a6b17769afe4ba16672f54da041d98f5f83a0ca8b';
  const presets=Object.freeze([
    ['Latest developments','What has changed since this report? Verify the main claims, cite dated sources and flag what remains uncertain.'],
    ['Why it matters','Who is most affected, and why? Explain the consequences locally and globally. Cite evidence and distinguish facts from forecasts.'],
    ['What to watch','Which decisions or events could change the outcome? Give a timeline, cite sources and label uncertainty.']
  ]);
  const keyIsValid=k=>/^(?:(?:brief|news|archive)-[a-f0-9]{24}|video-[a-zA-Z0-9_-]{11})$/.test(k);
  function link(item){
    const kind=item.archived?'archive':item.channel?'video':globalThis.PTDWorld.isBrief(item)?'brief':'news';
    const k=kind+'-'+item.id;
    if(!keyIsValid(k))throw Error('Invalid public item');
    return '/cosmos-next.html?ptd=ask&story='+k;
  }
  async function read(path,hash){
    const r=await fetch(path,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!r.ok)throw Error('Unavailable edition');
    if(!hash)return r.json();
    const text=(await r.text()).replace(/\r\n/g,'\n').trimEnd()+'\n';
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
    if(Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')!==hash)throw Error('Unexpected edition');
    return JSON.parse(text);
  }
  const clip=(s,n)=>{
    const text=String(s||'').replace(/\s+/g,' ').trim();
    if(text.length<=n)return text;
    if(n<10)return '';
    const part=text.slice(0,n-1).replace(/[\ud800-\udbff]$/,'');
    const end=part.lastIndexOf(' ');
    return (end>n*0.65?part.slice(0,end):part)+'…';
  };
  function context(title,description,excerpt,path){
    return {title:clip(title,150),description:clip(description,102),excerpt:clip(excerpt,600),path};
  }
  async function resolve(k){
    if(typeof k!=='string'||!keyIsValid(k))throw Error('Unknown story');
    const split=k.indexOf('-'),kind=k.slice(0,split),id=k.slice(split+1);
    if(kind==='archive'){
      const index=await read('/data/ptd-editions-v1.json',archiveHash);
      const row=index.items.find(r=>r[0]===id);
      if(!row||!index.public_only||index.publisher!=='PTD Today')throw Error('Missing archive entry');
      const [,stamp,type,title,topic]=row,month=stamp.slice(0,7);
      if(!/^\d{4}-\d{2}$/.test(month)||!index.months[month])throw Error('Unknown date');
      const file=await read('/data/ptd-issue-'+month+'.json',index.months[month]);
      const body=file.bodies?.[id];
      if(file.month!==month||!body?.length)throw Error('Missing text');
      const label=type==='scenario'?'Hypothetical AI scenario, not an event':'Historical reporting, verify independently';
      return context(title,[label,stamp.slice(0,10),topic].join(' · '),body.map(p=>p[1]).join(' '),'/?story='+id);
    }
    if(kind==='video'){
      const data=await read('/data/ptd-videos.json');
      const v=data.items.find(x=>x.id===id);
      if(data.public_only!==true||!globalThis.PTDVideo.eligible(v))throw Error('Unavailable video');
      return context(v.title,['Video topic only',v.channel,v.published_at.slice(0,10)].join(' · '),'',v.share);
    }
    const items=await globalThis.PTDWorld.read(kind==='brief');
    const article=items.find(x=>x.id===id);
    if(!article)throw Error('Missing article');
    return context(article.title,[kind==='brief'?'World Brief':'AI News',article.event_date,article.place].join(' · '),
      article.paragraphs.map(p=>p.text).join(' '),article.share);
  }
  function compose(story,query){
    const q=query.trim();
    if(q.length>300||q.length<4)throw Error('Please enter a question of 4 to 300 characters.');
    const base=q+'\n\nPTD Today · '+story.description+'\n'+story.title;
    const excerpt=clip(story.excerpt,650-base.length-3);
    return excerpt?base+'\n“'+excerpt+'”':base;
  }
  globalThis.PTDStory=Object.freeze({link,resolve,compose,presets});
})();
