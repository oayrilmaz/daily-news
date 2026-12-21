/* Public PTD Today headlines. No prompt, profile or token is sent with a feed request. */
(() => {
  'use strict';
  const issue = 'ptd_world_20261221';
  const checksum = '784e06186c213fe93fac03dc1fbe8e25c2f0f3b91d62798f5799173f3d8e73ea';
  const {byCode, subjects} = globalThis.PTDCatalog;
  const day = value => {
    const d = new Date(value);
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  };
  function isBrief(v) {
    return v?.type === 'world_brief' && v.edition === issue && v.as_of === '2026-12-21T19:43:00.000Z';
  }
  const time = v => Date.parse(isBrief(v) ? v.as_of : v.published_at);
  function accepts(v, brief, now) {
    return !!v && (brief ? isBrief(v) :
      v.type === 'ai_news' && v.edition === 'ptd_original_v1' && v.evidence === 'source_review_v2') &&
      v.visibility === 'public' && v.publisher === 'PTD Today' && /^[0-9a-f]{24}$/.test(v.id) &&
      v.share === '/ai-news/'+v.id+'.html' && !('url' in v || 'sources' in v || 'channel' in v) &&
      typeof v.title === 'string' && v.title.trim() && typeof v.place === 'string' &&
      typeof v.summary === 'string' && v.summary.trim() && subjects.includes(v.category) &&
      Array.isArray(v.countries) && v.countries.every(c => byCode.has(c)) &&
      Array.isArray(v.paragraphs) && v.paragraphs.length && v.paragraphs.every(p=>typeof p.text==='string') &&
      time(v) <= now + 300000;
  }
  async function read(brief, now) {
    const url = brief ? '/data/ptd-world-briefs.json' : '/data/ptd-ai-news.json';
    const r = await fetch(url, {cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',
      redirect:'error', signal:AbortSignal.timeout(8500)});
    if (!r.ok) throw Error('News feed unavailable');
    let feed;
    if (brief) {
      const text = (await r.text()).replace(/\r\n/g,'\n');
      const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
      if (Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')!==checksum)
        throw Error('Unexpected briefing version');
      feed=JSON.parse(text);
    } else feed = await r.json();
    if (feed?.public_only !== true || feed.version !== 1 || feed.edition !== (brief ? issue : 'ptd_original_v1') ||
        !Array.isArray(feed.items) || !feed.items.length || !feed.items.every(v=>accepts(v,brief,now)))
      throw Error('Unexpected public feed');
    return feed.items;
  }
  // Suppress near-identical retellings without combining different stories about the same country.
  const words = s => new Set(s.toLowerCase().normalize('NFKC').match(/[\p{L}\d]{3,}/gu) || []);
  function merge(news, briefs) {
    const seen = new Set(), first=[];
    for (const v of [...news,...briefs]) {
      if (seen.has(v.share)) continue;
      if (isBrief(v)) {
        const title = words(v.title);
        if (news.some(n=>{
          if (n.event_date!==v.event_date || !n.countries.some(c=>v.countries.includes(c))) return false;
          const other=words(n.title), shared=[...title].filter(w=>other.has(w)).length;
          return shared>=4 && shared>=0.65*Math.min(title.size,other.size);
        })) continue;
      }
      seen.add(v.share); first.push(v);
    }
    return first.sort((a,b)=>time(b)-time(a));
  }
  // Show different regions and topics first within a day. Keep all remaining articles accessible.
  function diverse(list) {
    const pending = list.map((item,i)=>({item,i,region:byCode.get(item.countries[0])?.regions[0]||'World'}));
    const places=new Set(), topics=new Set(), chosen=[];
    while (pending.length && chosen.length<10) {
      const score = x => (places.has(x.region)?0:18)+(topics.has(x.item.category)?0:9)-x.i;
      const best = pending.reduce((a,b)=>score(b)>score(a)?b:a);
      chosen.push(best.item); topics.add(best.item.category); places.add(best.region);
      pending.splice(pending.indexOf(best),1);
    }
    return chosen.concat(pending.map(x=>x.item));
  }
  function top(items, now=Date.now()) {
    const today=day(now);
    const recent=items.filter(x=>time(x)<=now+300000 && time(x)>now-86400000);
    const current=recent.filter(x=>day(time(x))===today);
    const earlier=recent.filter(x=>day(time(x))!==today);
    return [...diverse(current),...diverse(earlier)].slice(0,10);
  }
  function globalRequest(value) {
    if(/[^a-zA-Z\s’'.,?!-]/u.test(value)||/\bUS\b/i.test(value))return false;
    const q=value.toLowerCase().replace(/[’']/g,'').replace(/[^a-z ]/g,' ').trim().replace(/\s+/g,' ');
    const rest=q.replace(/\b(?:please|can|you|could|give|show|tell|share|me|the|a|an|of|for|i|need|to|see|want|what|is|are|whats|in|happening|happened|going|on|all|around|across|from|right|now|today|todays|latest|biggest|top|main|current|important|global|globally|world|worldwide|international|major|breaking|news|stories|briefing|developments|headlines|events|updates|daily|summary|roundup)\b/g,'').trim();
    return !rest && (/\b(news|headlines|developments|stories|events|updates|briefing|roundup)\b/.test(q) ||
      (/\b(happening|happened|going on)\b/.test(q)&&/\b(world|globally|worldwide)\b/.test(q))) &&
      (/\b(global|world|international|worldwide|globally|today|todays|latest|top|current|major|breaking)\b/.test(q) || /^(news|headlines)$/.test(q));
  }
  function attach({input,button,status}) {
    if(!input||!button||!status) return;
    const box = document.createElement('section');
    box.className='ptd-world-box';
    box.hidden=true;
    box.setAttribute('aria-label','Top global news');
    status.after(box);
    const shortcut=document.createElement('button');
    shortcut.type='button';shortcut.className='ptd-news-shortcut';
    shortcut.textContent='Read top global stories';
    shortcut.setAttribute('aria-expanded','false');
    status.before(shortcut);
    let request=0, mode=false;
    const link = (title,url) => {
      const a=document.createElement('a');a.href=url;a.textContent=title;
      a.target='_blank';a.rel='noopener noreferrer';return a;
    };
    const reset=()=>{request++;button.removeAttribute?.('aria-expanded');box.hidden=true;box.replaceChildren();shortcut.setAttribute('aria-expanded','false');};
    async function show() {
      const seq=++request;
      box.hidden=false;
      if(mode)button.setAttribute('aria-expanded','true');
      shortcut.setAttribute('aria-expanded','true');
      const label=document.createElement('p');label.setAttribute('role','status');
      label.textContent='Loading global news…';box.replaceChildren(label);
      const now=Date.now();
      const [news,briefs]=await Promise.all([read(false,now).catch(()=>null),read(true,now).catch(()=>null)]);
      if(seq!==request||!box.isConnected)return;
      const rows=top(merge(news||[],briefs||[]),now);
      label.textContent=rows.length?'Top global stories · Last 24 hours':'No public stories from the past 24 hours are available right now.';
      if(!news||!briefs)label.textContent=rows.length?'Recent global stories · Some updates are unavailable':'The latest headlines could not be loaded. Please try again shortly.';
      for(const item of rows){
        const detail=document.createElement('details'), title=document.createElement('summary');
        title.textContent=item.title;
        const place=document.createElement('small');
        place.textContent=[item.place,item.category,'Event on '+new Date(item.event_date+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric'})].filter(Boolean).join(' · ');
        const intro=document.createElement('p');intro.textContent=item.summary;
        detail.append(title,place,intro,link('Read full brief ↗',item.share));box.append(detail);
      }
      box.append(link('Open the news timeline ↗','/'));
      const note=document.createElement('small');
      note.textContent='From PTD Today’s public edition. No private question was submitted by this news view.';
      box.append(note);
      box.scrollIntoView?.({block:'nearest'});
    }
    shortcut.onclick=()=>box.hidden?void show():reset();
    const original=button.textContent;
    const privacy=status.parentElement?.querySelector('.cosmos-ask-privacy');
    const privateNotice=privacy?.textContent;
    function sync(){
      if(button.disabled)return;
      mode=globalRequest(input.value);
      if(privacy)privacy.textContent=mode?'Read the public edition. This shortcut does not send or save a private question.':privateNotice;
      status.hidden=true;
      button.textContent=mode?'Show global news':original;
      shortcut.hidden=mode;
      reset();
    }
    input.addEventListener('input',sync);
    // Recognized digest requests read the public edition without calling the private assistant.
    // A more specific question still uses the existing authenticated private workflow.
    button.addEventListener('click',event=>{
      if(button.disabled)return;
      if(!globalRequest(input.value)){reset();return;}
      event.preventDefault();event.stopImmediatePropagation();status.hidden=true;
      void show();
    },true);
    sync();
    return {show,reset};
  }
  globalThis.PTDWorld=Object.freeze({read,merge,top,isBrief,time,day,diverse,globalRequest,attach});
})();
