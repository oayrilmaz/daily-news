// Internal research selection only. Never publishes source headlines.
import '../assets/ptd-catalog.js';

const {classify,subjects,regions,normalize,byCode}=globalThis.PTDCatalog;
const DAY=86400000;
const BATCH=120, PAIR_BUDGET=72;
const STOP=new Set('about after again against also among and are been before being both could from have into more most news only over said says some than that their them then there these they this those through today under upon very what when where which while will with would year years report reports latest update updates'.split(' '));
function terms(title){return new Set((normalize(title).match(/[\p{L}\p{N}]+/gu)||[]).filter(w=>w.length>=3&&!STOP.has(w)&&!/^\d+$/.test(w)));}
function ownerKey(host){const h=host.toLowerCase().replace(/^www\./,'');if(/(?:^|\.)bbc\.(?:com|co\.uk)$/.test(h))return 'bbc';return h.split('.').slice(/\.(?:co|com|org|net|gov|ac)\.[a-z]{2}$/.test(h)?-3:-2).join('.');}
// Similarity is a research hint, NOT evidence of the same event or source
// independence. All original writer, validator and reviewer gates still apply.
function researchPairs(pool){
  const inverted=new Map(), ts=pool.map(c=>terms(c.x.title));
  for(let i=0;i<pool.length;i++)for(const w of ts[i]){if(!inverted.has(w))inverted.set(w,[]);inverted.get(w).push(i);}
  const pairs=[];
  for(let i=0;i<pool.length;i++){
    const hits=new Map();
    for(const w of ts[i]){const ids=inverted.get(w);if(ids.length>90)continue;for(const j of ids)if(j>i)hits.set(j,(hits.get(j)||0)+1);}
    for(const [j,n] of hits){
      if(n<2||ownerKey(pool[i].x.publisher)===ownerKey(pool[j].x.publisher))continue;
      const score=n/Math.max(ts[i].size,ts[j].size,1);
      if(score<0.24||score>=0.85)continue;
      pairs.push({a:pool[i],b:pool[j],score});
    }
  }
  return pairs.sort((a,b)=>b.score-a.score||recentFirst(a.a.x,b.a.x));
}
export function pairHints(rows){
  return researchPairs(rows.map(x=>({x}))).slice(0,60).map(p=>[p.a.x.id,p.b.x.id]);
}
const when=x=>Date.parse(x.published||x.indexed);
const recentFirst=(a,b)=>when(b)-when(a)||a.url.localeCompare(b.url);
function canonical(raw){
  try{
    if(typeof raw!=='string'||raw.length>1600||/[\\\s\x00-\x1f]/.test(raw))return null;
    const u=new URL(raw);
    if(u.protocol!=='https:'||u.password||u.username||u.port||!u.hostname.includes('.')||u.pathname==='/')return null;
    if(/^(?:localhost|.*\.(?:invalid|local|example|test)|[.\d]+)$/i.test(u.hostname))return null;
    u.hash='';
    for(const key of [...u.searchParams.keys()])if(/^(?:utm_.+|fbclid|gclid|mc_[ce]id)$/i.test(key))u.searchParams.delete(key);
    return u;
  }catch{return null;}
}
function prepare(raw,now){
  if(!raw||!['globalvoices','gdelt'].includes(raw.via))return null;
  const u=canonical(raw.url),time=when(raw);
  if(!u||!Number.isFinite(time)||time>now||time<now-3*DAY)return null;
  const fromGV=raw.via==='globalvoices';
  if(fromGV?(u.hostname!=='globalvoices.org'||!raw.published):(!raw.indexed||raw.published))return null;
  const host=u.hostname.replace(/^www\./,'');
  const title=String(raw.title||'').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim();
  if(title.length<12||title.length>260||/\b(?:sponsored|advertorial|paid content|casino|betting odds|promo code|access denied|enable javascript|404 not found|just a moment|sign in to continue)\b/i.test(title))return null;
  if(/\/(?:classifieds|jobs|coupons|shopping|advertorial|sponsored|obituaries|crossword|press-releases)\//i.test(u.pathname))return null;
  // Archived articles occasionally reappear in the index. Don't present an
  // old article with a dated path as newly reported.
  const parts=u.pathname.match(/\/(20\d\d)[/-](\d\d)[/-](\d\d)(?:[/-]|$)/);
  if(parts&&Date.UTC(+parts[1],+parts[2]-1,+parts[3])<now-4*DAY)return null;
  const url=u.href;
  const tags=fromGV&&Array.isArray(raw.tags)?raw.tags.filter(t=>typeof t==='string').slice(0,24):[];
  const labels=classify({title,countries:raw.countries,tags,url});
  const iso=new Date(time).toISOString();
  return {title,url,publisher:fromGV?'Global Voices':host,via:raw.via,
    ...(fromGV?{published:iso,author:String(raw.author||'').slice(0,100),tags}:{indexed:iso}),
    countries:labels.countries};
}
function titleKey(x){return normalize(x.title.replace(/\s+\|\s+[^|]{1,40}$/,'')).slice(0,110);}
export function select(raw,prior,now){
  const urls=new Set(prior.map(x=>x.url)),titles=new Set(prior.map(titleKey));
  const pool=[];
  for(const x of raw.map(r=>prepare(r,now)).filter(Boolean).sort(recentFirst)){
    const key=x.publisher+'|'+titleKey(x);if(!key||urls.has(x.url)||titles.has(key))continue;
    urls.add(x.url);titles.add(key);
    pool.push({x,...classify(x)});
  }
  const picked=new Set(),sources=new Map(),coverage=new Map();
  function choose(candidate){
    if(!candidate||picked.has(candidate)||picked.size>=BATCH)return;
    picked.add(candidate);
    const {publisher}=candidate.x;
    sources.set(publisher,(sources.get(publisher)||0)+1);
    for(const name of candidate.subjects)coverage.set(name,(coverage.get(name)||0)+1);
  }
  const ok=c=>!picked.has(c)&&(sources.get(c.x.publisher)||0)<6;
  // Reserve space for likely corroborating reports, balancing subject coverage.
  // The old selector chose isolated headlines before looking for matches.
  const pairs=researchPairs(pool);
  const pairOK=p=>[p.a,p.b].every(c=>picked.has(c)||ok(c))&&(!picked.has(p.a)||!picked.has(p.b));
  const choosePair=p=>{if(p&&picked.size+Number(!picked.has(p.a))+Number(!picked.has(p.b))<=PAIR_BUDGET){choose(p.a);choose(p.b);}};
  for(let pass=1;pass<=2;pass++)for(const s of subjects){
    if((coverage.get(s)||0)<pass*2)choosePair(pairs.find(p=>pairOK(p)&&p.a.subjects.includes(s)&&p.b.subjects.includes(s)));
  }
  for(const p of pairs)if(pairOK(p))choosePair(p);
  // Give small regions and topics a place before filling by recency. Do not
  // rewrite timestamps or duplicate a story to make up a missing category.
  for(let pass=1;pass<=2;pass++)for(const r of regions){
    if([...picked].filter(c=>c.regions.includes(r)).length<pass)
      choose(pool.find(c=>ok(c)&&c.regions.includes(r)));
  }
  for(let count=1;count<=7&&picked.size<BATCH;count++){
    for(const s of subjects){
      if((coverage.get(s)||0)>=count)continue;
      choose(pool.find(c=>ok(c)&&c.subjects.includes(s)));
    }
  }
  // Prefer underrepresented countries and outlets when filling remaining slots.
  const represented=new Set([...picked].flatMap(c=>c.countries));
  for(const c of pool){
    if(!ok(c)||!c.countries.some(k=>!represented.has(k)))continue;
    choose(c);for(const k of c.countries)represented.add(k);
  }
  for(let cap=1;cap<=6&&picked.size<BATCH;cap++){
    for(const c of pool)if(ok(c)&&(sources.get(c.x.publisher)||0)<cap&&picked.size<BATCH)choose(c);
  }
  return [...picked].map(c=>c.x).sort(recentFirst);
}
