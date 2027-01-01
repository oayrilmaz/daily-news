/* Public PTD Today headlines. No prompt, profile or token is sent with a feed request. */
(() => {
  'use strict';
  // Each dated file is immutable. Keep each publication under its original date.
  const editions = Object.freeze([
    {issue:'ptd_world_20261226', asOf:'2026-12-26T14:12:38.150Z', file:'ptd-world-20261226.json',
      checksum:'a07e674d568c22852d76ee4a870951ef81b743bf70f80a9cce902c55f8d23114'},
    {issue:'ptd_world_20261223', asOf:'2026-12-23T15:58:05.550Z', file:'ptd-world-20261223.json',
      checksum:'3d1fb47e156235f551d6274b2bb96e4057d45a229fa95470ae26f922653bf76a'},
    {issue:'ptd_world_20261222', asOf:'2026-12-22T14:25:28.460Z', file:'ptd-world-20261222.json',
      checksum:'6c8da3f9bf07445dbcb422d2df0c3daaf6725f2ab14daf4700bd50e9eb60f48d'},
    {issue:'ptd_world_20261221', asOf:'2026-12-21T19:43:00.000Z', file:'ptd-world-briefs.json',
      checksum:'784e06186c213fe93fac03dc1fbe8e25c2f0f3b91d62798f5799173f3d8e73ea'}
  ].map(Object.freeze));
  // The release audit uses the bundled, pinned editions. An open timeline
  // can also discover later editions without reloading the reader's page.
  const known=new Map(editions.map(e=>[e.issue,e]));
  const options=ms=>({cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',
    redirect:'error',signal:AbortSignal.timeout(ms)});
  async function additions(now) {
    const response=await fetch('/data/ptd-world-index.json',options(3500));
    if(!response.ok)return [];
    const raw=await response.text();
    if(raw.length>131072)return [];
    const index=JSON.parse(raw);
    if(!Array.isArray(index)||index.length<=known.size||index.length>known.size+31)return [];
    // Require the entire existing list, unchanged. Never accept an arbitrary
    // path, rollback, future publication or replacement of a verified digest.
    const extra=[];
    let previous=Infinity, matched=0;
    for(const e of index){
      const t=Date.parse(e.asOf);
      if(!(t<previous)||new Date(t).toISOString()!==e.asOf)return [];
      previous=t;
      const pinned=known.get(e.issue);
      if(pinned){
        if(e.asOf!==pinned.asOf||e.file!==pinned.file||e.checksum!==pinned.checksum)return [];
        matched++;
        continue;
      }
      const stamp=e.asOf.slice(0,10).replaceAll('-','');
      if(t>now||t<=Date.parse(editions[0].asOf)||e.issue!=='ptd_world_'+stamp||
         e.file!=='ptd-world-'+stamp+'.json'||typeof e.checksum!=='string'||
         !/^[a-f0-9]{64}$/.test(e.checksum)||extra.some(x=>x.issue===e.issue))return [];
      extra.push(Object.freeze(e));
    }
    return matched===known.size?extra:[];
  }
  const {byCode, subjects} = globalThis.PTDCatalog;
  const day = value => {
    const d = new Date(value);
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  };
  function isBrief(v) {
    return v?.type === 'world_brief' && known.has(v.edition) && v.as_of===known.get(v.edition).asOf;
  }
  const time = v => Date.parse(isBrief(v) ? v.as_of : v.published_at);
  function accepts(v, brief, now) {
    return !!v && (brief ? v.type==='world_brief' && v.as_of===brief.asOf && !('evidence' in v) :
      v.type === 'ai_news' && v.edition === 'ptd_original_v1' && ['source_review_v2','desk_review_v1'].includes(v.evidence)) &&
      v.visibility === 'public' && v.publisher === 'PTD Today' && /^[0-9a-f]{24}$/.test(v.id) &&
      v.share === '/ai-news/'+v.id+'.html' && !('url' in v || 'sources' in v || 'channel' in v) &&
      typeof v.title === 'string' && v.title.trim() && typeof v.place === 'string' &&
      typeof v.summary === 'string' && v.summary.trim() && subjects.includes(v.category) &&
      Array.isArray(v.countries) && v.countries.every(c => byCode.has(c)) &&
      Array.isArray(v.paragraphs) && v.paragraphs.length && v.paragraphs.every(p=>typeof p.text==='string') &&
      Date.parse(brief?v.as_of:v.published_at) <= now + 300000;
  }
  async function readFile(brief, now) {
    const url = brief ? '/data/'+brief.file : '/data/ptd-ai-news.json';
    const r = await fetch(url,options(8500));
    if (!r.ok) throw Error('News feed unavailable');
    let feed;
    if (brief) {
      const text = (await r.text()).replace(/\r\n/g,'\n');
      const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
      if (Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')!==brief.checksum)
        throw Error('Unexpected briefing version');
      feed=JSON.parse(text);
    } else feed = await r.json();
    if (feed?.public_only !== true || feed.version !== 1 || feed.edition !== (brief ? brief.issue : 'ptd_original_v1') ||
        (brief && (feed.as_of!==brief.asOf||feed.items?.length!==12)) ||
        !Array.isArray(feed.items) || !feed.items.length || !feed.items.every(v=>v?.edition===feed.edition&&accepts(v,brief,now)))
      throw Error('Unexpected public feed');
    return feed.items;
  }
  async function read(brief, now=Date.now(), refresh=false) {
    if(!brief)return readFile(null,now);
    const available=[...known.values()].filter(e=>Date.parse(e.asOf)<=now+300000);
    if(!available.length)return [];
    const pinned=Promise.allSettled(available.map(e=>readFile(e,now)));
    const extra=refresh?await additions(now).catch(()=>[]):[];
    const fresh=await Promise.allSettled(extra.map(async e=>{
      const items=await readFile(e,now);
      if(new Set(items.map(x=>x.id)).size!==items.length)throw Error('Duplicate brief');
      if(known.has(e.issue)&&known.get(e.issue).checksum!==e.checksum)throw Error('Edition changed');
      known.set(e.issue,e);
      return items;
    }));
    const files=[...fresh,...await pinned];
    // One unavailable or modified edition must never hide the other dates.
    const items=files.flatMap(r=>r.status==='fulfilled'?r.value:[]);
    if(!items.length)throw Error('Unexpected briefing version or unavailable editions');
    return items.sort((a,b)=>time(b)-time(a));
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
  // Only general, present-day digests belong in the public reader. Never
  // discard a place, subject, historical date or personal qualifier to match.
  const digestWords = new Set((
    'please kindly can could would will you i id like want need me help with give show tell share '+
    'provide list bring get pull up fetch deliver display read find see know summarize summarise outline '+
    'brief cover catch update fill highlights highlight recap rundown round digest overview snapshot '+
    'the a an of for to in on at from around across all over what whats is are has been and '+
    'happening happened going taking place new right now today todays latest biggest top main key '+
    'current recent most important major breaking leading daily global globally world worlds '+
    'worldwide international globe news stories briefing developments headlines events updates '+
    'summary roundup'
  ).split(' '));
  function digestSize(value) {
    if(typeof value!=='string'||value.length>650)return 0;
    let q=value.normalize('NFKC').toLowerCase().replace(/[’‘']/g,'')
      .replace(/[.,?!:;–—-]/g,' ').replace(/\s+/g,' ').trim();
    if(!q||/[^a-z0-9 ]/.test(q)||/\b(?:on|from|for) me\b/.test(q))return 0;
    q=q.replace(/\b(?:the )?(?:last|past) 24 hours\b/g,'latest')
      .replace(/\bworld wide\b/g,'worldwide').replace(/\bround up\b/g,'roundup');
    // Accept an explicit number of top stories, never a year or date.
    const count=q.match(/\btop (10|[1-9]|one|two|three|four|five|six|seven|eight|nine|ten)\b/);
    if(count)q=q.replace(count[0],'top');
    if(!q.split(' ').every(word=>digestWords.has(word)))return 0;
    const global=/\b(global|world|worlds|globe|international|worldwide|globally)\b/.test(q);
    const current=/\b(today|todays|latest|top|current|major|breaking|now)\b/.test(q);
    const digest=/\b(news|headlines|developments|stories|events|updates|briefing|roundup|highlights|recap|digest|rundown)\b/.test(q)||(global&&/\bupdate\b/.test(q));
    const activity=global&&/\b(happening|happened|going on|taking place|whats new|what is new)\b/.test(q);
    if(!activity&&!(digest&&(global||current||/^(?:please )?(?:news|headlines)(?: please)?$/.test(q))))return 0;
    if(!count)return 10;
    return Number(count[1])||'zero one two three four five six seven eight nine ten'.split(' ').indexOf(count[1]);
  }
  const globalRequest=value=>digestSize(value)>0;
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
    let request=0, mode=false, opened=false;
    const link = (title,url) => {
      const a=document.createElement('a');a.href=url;a.textContent=title;
      a.target='_blank';a.rel='noopener noreferrer';return a;
    };
    const reset=()=>{request++;button.removeAttribute?.('aria-expanded');box.hidden=true;box.replaceChildren();shortcut.setAttribute('aria-expanded','false');};
    async function show(limit=10) {
      const seq=++request;
      const refresh=opened;
      opened=true;
      box.hidden=false;
      if(mode)button.setAttribute('aria-expanded','true');
      shortcut.setAttribute('aria-expanded','true');
      const label=document.createElement('p');label.setAttribute('role','status');
      label.textContent='Loading global news…';box.replaceChildren(label);
      const now=Date.now();
      const list=document.createElement('div');
      const note=document.createElement('small');
      note.textContent='From PTD Today’s public edition. This reader does not send or save your question.';
      box.append(list,link('Open the news timeline ↗','/'),note);
      const panels=new Map();
      function story(item){
        if(panels.has(item.share))return panels.get(item.share);
        const detail=document.createElement('details'), title=document.createElement('summary');
        title.textContent=item.title;
        const place=document.createElement('small');
        place.textContent=[item.place,item.category,'Event on '+new Date(item.event_date+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric'})].filter(Boolean).join(' · ');
        const intro=document.createElement('p');intro.textContent=item.summary;
        detail.append(title,place,intro,link('Read full brief ↗',item.share));
        if(globalThis.PTDStory)detail.append(link('✧ Ask COSMOS about this story',globalThis.PTDStory.link(item)));
        globalThis.PTDMoments?.mount(detail,item);
        panels.set(item.share,detail);
        return detail;
      }
      // A slow or failed feed must not hold up the other. A later response
      // cannot reopen a dismissed digest or replace a new question.
      const feeds=[undefined,undefined];
      let displayed=false;
      function render(){
        if(seq!==request||!box.isConnected)return;
        const pending=feeds.includes(undefined), partial=feeds.includes(null);
        const all=merge(feeds[0]||[],feeds[1]||[]);
        let rows=top(all,now).slice(0,limit);
        if(!rows.length&&pending)return;
        if(rows.length){
          label.textContent=rows.some(x=>day(time(x))===day(now))?
            'Top global stories · Last 24 hours':'No new edition today yet. Showing the past 24 hours.';
          if(!pending&&partial)label.textContent+=' Some updates are unavailable.';
        }else if(all.length){
          const latest=day(time(all[0]));
          const date=new Date(time(all[0])).toLocaleDateString(undefined,{month:'long',day:'numeric',year:'numeric'});
          label.textContent='No stories available from the last 24 hours. Latest available edition · '+date;
          rows=diverse(all.filter(x=>day(time(x))===latest)).slice(0,limit);
        }else{
          label.textContent='The latest headlines could not be loaded. Try again or open the timeline below.';
        }
        const focused=document.activeElement;
        const restoreFocus=list.contains(focused);
        list.replaceChildren(...rows.map(story));
        if(restoreFocus&&focused.isConnected)focused.focus({preventScroll:true});
        if(!displayed)box.scrollIntoView?.({block:'nearest'});
        displayed=true;
      }
      await Promise.all([false,true].map(async (brief,i)=>{
        feeds[i]=await read(brief,now,refresh).catch(()=>null);
        render();
      }));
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
      const limit=digestSize(input.value);
      if(!limit){reset();return;}
      event.preventDefault();event.stopImmediatePropagation();status.hidden=true;
      void show(limit);
    },true);
    sync();
    return {show,reset};
  }
  globalThis.PTDWorld=Object.freeze({editions,read,merge,top,isBrief,time,day,diverse,globalRequest,attach});
})();
