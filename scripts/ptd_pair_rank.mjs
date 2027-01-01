// Relative priority within the publisher's already eligible pairs. Never
// infer an event date, certify independence or discard a page here.
const ignored=new Set(`the and for from with more said says that these this those when where there their
were was would could may had has will also are after before during over under since last next into been
first new latest local state public city government minister president national prime police chief official
mayor council leader governor senator general captain coach director manager
week month year today yesterday tomorrow morning afternoon evening night sunday monday tuesday wednesday
thursday friday saturday january february march april june july august september october november december
news statement reported spokesperson source confirmed announced according report agency interview media
según este esta para una unos las del hoy ayer dijo tras desde como por con dos los entre sobre ante años durante
lunes martes miércoles jueves viernes sábado domingo hoy ayer hoje ontem diciembre dezembro janeiro enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre
dec sep oct jan feb mar apr jun jul aug sept nov move measure proposal decision issue update event`.split(/\s+/));

// Compare the principal action in each heading. A shared actor and location
// can describe different acts, even when several background paragraphs agree.
const acts=new Map();
for(const group of [
  'approve authorize adopt endorse', 'reject veto block', 'plan propose consider',
  'open inaugurate launch unveil', 'close suspend halt', 'delay postpone',
  'arrest detain', 'convict sentence', 'release free', 'sign',
  'elect appoint', 'resign quit', 'raise boost increase', 'cut lower reduce',
  'meet visit', 'defeat beat win', 'evacuate rescue'
]){
  for(const verb of group.split(' ')){
    const base=verb.replace(/e$/,'');
    for(const form of [verb,verb+(/(?:ss|ch|to)$/.test(verb)?'es':'s'),base+'ed',base+'ing'])
      acts.set(form,group);
  }
}
for(const [past,verb] of Object.entries({met:'meet',won:'win',winning:'win',cutting:'cut',
  rose:'raise',chose:'appoint',freed:'free'}))acts.set(past,acts.get(verb));
const common=(a,b)=>[...a].filter(t=>b.has(t));
function terms(line,lower){
  const words=new Set();
  for(const raw of line.normalize('NFKC').match(/[\p{L}]{3,}/gu)||[]){
    const token=raw.toLowerCase();
    if(acts.has(token)||ignored.has(token))continue;
    const word=token.length>4?token.replace(/(?<![siu])s$/,''):token;
    if(ignored.has(word))continue;
    words.add(word);
    if(raw===token)lower?.add(word);
  }
  return words;
}

const months='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const monthDay=/\b(?:(\d{1,2})\s+)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?(?:\s+(\d{1,2})\b)?(?:,?\s+(\d{4})\b)?/gi;
function timing(lead){
  // These are literal time clues in the reporting. A publication timestamp
  // or the word "today" cannot substitute for them.
  const days=new Set(),years=new Set();
  for(const [,first,month,last,year] of lead.matchAll(monthDay)){
    const day=Number(first||last);
    if(day>=1&&day<=31){
      days.add((months.indexOf(month.slice(0,3).toLowerCase())+1)+'-'+day);
      if(year)years.add(year);
    }
  }
  for(const [,year,m,d] of lead.matchAll(/\b(\d{4})-(\d\d)-(\d\d)\b/g)){
    days.add(Number(m)+'-'+Number(d));
    years.add(year);
  }
  const weekdays=new Set(lead.toLowerCase().match(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/g)||[]);
  return {days,weekdays,years};
}
function timingScore(a,b){
  if(a.days.size===1&&b.days.size===1){
    if(a.years.size>1||b.years.size>1)return 0;
    if(a.years.size&&b.years.size&&!common(a.years,b.years).length)return -8;
    return common(a.days,b.days).length?3:-8;
  }
  if(a.weekdays.size===1&&b.weekdays.size===1)
    return common(a.weekdays,b.weekdays).length?3:-4;
  return 0;
}

function agency(label){
  return label.toLowerCase().replace(/^(?:the )?associated press$/,'ap')
    .replace(/^agence france-presse$/,'afp');
}
// Bring the actual account of how facts were gathered into the review
// packet. A reference to witnesses never establishes independence by itself.
const observed=/\b(?:(?:our |a |the )?(?:reporters?|correspondents?|journalists?) (?:at the scene |on site |there )?(?:observed|saw|attended|interviewed|witnessed|spoke to)|(?:we|our team) (?:observed|witnessed|interviewed)|interviews? (?:by|with) (?:our|several)|witness(?:es)? (?:told|interviewed by)|testigos? (?:contaron|dijeron|relataron)|testemunhas? (?:contaram|disseram)|(?:nuestros?|nossos?) (?:reporteros|repórteres|periodistas) (?:presenciaron|viram|observaron|entrevistaram))\b/i;
export const directReporting=line=>observed.test(line);
function features(p){
  const opening=p.lines.slice(0,2).join(' ');
  const lower=new Set(),body=terms(opening,lower),heading=terms(p.heading);
  const actions=new Set((p.heading.toLowerCase().match(/[a-z]+/g)||[]).map(w=>acts.get(w)).filter(Boolean));
  const credited=new Set((p.wires||[]).map(agency));
  // An original agency story may carry no explicit wire credit.
  if(p.url&&URL.canParse(p.url)){
    const host=new URL(p.url).hostname.replace(/^www\./,'');
    if(host==='reuters.com')credited.add('reuters');
    if(host==='apnews.com')credited.add('ap');
  }
  for(const source of opening.matchAll(/\b(?:according to|reported by|quoting|citing|as reported by) (reuters|the associated press|associated press|afp|ap|xinhua|yonhap|pti|pa media)\b/gi))
    credited.add(agency(source[1]));
  // A long verbatim run in the opening can indicate a shared origin even
  // if the rest of the page contains enough unique text to pass copy checks.
  const words=opening.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
  const runs=new Set();
  for(let i=0;i+12<=words.length;i++)runs.add(words.slice(i,i+12).join(' '));
  return {body,heading,lower,actions,credited,runs,time:timing(p.lines[0]||''),
    release:/\b(?:in (?:a|an|its|the) (?:written |joint |official )?statement|(?:press|news|media) release|statement (?:issued|released|posted)|announced on social media)\b/i.test(opening),
    observed:p.lines.some(directReporting)};
}

// Cache only for a single preflight. Pages acquired in a later scan might
// carry new reporting even if the URL and title have not changed.
export function rankEvidence(a,b,cache){
  function read(p){
    if(cache?.has(p))return cache.get(p);
    const f=features(p);
    cache?.set(p,f);
    return f;
  }
  const x=read(a),y=read(b);
  const overlap=common(x.body,y.body);
  const focus=overlap.filter(w=>x.heading.has(w)||y.heading.has(w));
  const subjects=focus.filter(w=>x.lower.has(w)||y.lower.has(w));
  const sameAction=common(x.actions,y.actions).length>0;
  const different=x.actions.size===1&&y.actions.size===1&&!sameAction;
  const when=timingScore(x.time,y.time);
  let score=subjects.length?3:focus.length?-8:-13;
  let reason=subjects.length?'common lead subject':focus.length?'names or setting only':'background overlap';
  if(sameAction&&subjects.length)score+=3;
  if(when>0&&subjects.length&&!different)score+=when;
  if(when<0){score+=when;reason='different time clues';}
  if(different){score-=12;reason='different headline actions';}
  if(subjects.length&&!different&&when>=0)score+=2*(Number(x.observed)+Number(y.observed));
  if(x.release&&y.release&&!x.observed&&!y.observed){score-=16;reason='possible shared announcement';}
  if(common(x.runs,y.runs).length){score-=17;reason='shared opening text';}
  if(common(x.credited,y.credited).length){score-=24;reason='shared agency attribution';}
  return {score:Math.max(-24,score),reason};
}

// A long-form candidate needs facts distributed across the two reports.
// Count distinct passages, not repeated mentions of one place or person.
// A number alone (especially a year) never qualifies as a match.
function detailTerms(line){
  const set=terms(line);
  for(const n of line.match(/\b\d{2,}(?:[.,]\d+)*\b/g)||[]){
    if(!/^20\d\d$/.test(n))set.add(n);
  }
  return set;
}
export function passageSupport(a,b,cache=new Map()){
  function rows(p){
    if(!cache.has(p))cache.set(p,p.lines.map(detailTerms));
    return cache.get(p);
  }
  const left=rows(a),right=rows(b);
  const topic=new Set([...terms(a.heading),...terms(b.heading)]);
  const facts=new Set(),ls=new Set(),rs=new Set();
  let lead=0;
  for(const [i,l] of left.entries())for(const [j,r] of right.entries()){
    if(a.lines[i]===b.lines[j])continue;
    const shared=common(l,r);
    const detail=shared.filter(x=>!topic.has(x));
    if(i<2&&j<2)lead=Math.max(lead,shared.length);
    if(shared.length<3||!detail.length||!shared.some(x=>/^\p{L}/u.test(x)))continue;
    ls.add(i);rs.add(j);
    for(const x of detail)facts.add(x);
  }
  const spread=Math.min(ls.size,rs.size,Math.floor(facts.size/2));
  return {lead,spread,details:facts.size,
    score:Math.min(12,spread*3)+Math.min(8,facts.size)+Math.min(5,lead)};
}
