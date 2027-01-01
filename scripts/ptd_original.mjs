// The writer and the independent reviewer still see the numbered primary
// evidence. Nothing from a publisher record belongs in an edition's JSON.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
export const edition='ptd_original_v1';
export const sourceKey=url=>createHash('sha256').update(url).digest('hex');

const media = /\b(?:reuters|a\s*\.?\s*p\.?\s+news|associated press|agence france[ -]presse|afp|upi|xinhua|anadolu|yonhap|bloomberg|the guardian|the daily star|the verge|the hindu|hurriyet daily news|hürriyet daily news|daily sabah|dhaka tribune|geo news|global news canada|sbs news|the japan times|the jordan times|the straits times|the bangkok post|the new york post|the economist|the independent|sciencenews|science news|the telegraph|the times of london|the jakarta post|the korea times|premium times|politico|axios|nyt|wsj|nhk|cbc|swissinfo|rappler|news24|vnexpress|global voices|channel news asia|al[ -]?jazeera|korea herald|france\s?24|euronews|africanews|cnbc|msnbc|abc news|cbs news|nbc news|fox news|bbc|cnn|pbs|npr|sky sports|sky news|espn|techcrunch|ars technica|south china morning post|washington post|new york times|financial times|wall street journal|el pa[ií]s|channel news ?asia|indian express|kyiv independent|straits times|arab news|times of india|yahoo news|reddit|youtube|stack exchange|tiktok|instagram|facebook|twitter|linkedin|whatsapp|social media|news agency|wire service|news outlet|broadcaster|newspaper|media reports?|press reports?|according to|as reported|reported by|citing|told reporters|reports? (?:describe|say|said|show)|press release)\b|\b(?:AP|DW|CNA|TRT|EFE|AFP|PA Media)\b|(?:https?:|www\.|[\p{L}\d-]+\.(?:com|org|net|edu|gov|int|info|io|co|news|uk|au|de|fr|in|it|tv|ca)\b|\[\s*\d+|[<>@]|[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff])/iu;

// A publisher's first DNS label can also be an ordinary subject word.
// For these hosts look for the actual brand or an explicit outlet credit.
// URL, linked-copy and attribution checks above this per-source check still apply.
const outletNames=new Map([
  ['goal.com',/\bgoal\s*(?:dot\s*com|news|journalists?|reporters?)\b/i],
  ['cricket.com.au',/\bcricket\s*dot\s*com\s*dot\s*au\b/i],
  ['cricket.com',/\bcricket\s*dot\s*com\b/i],
  ['finance.yahoo.com',/\byahoo\s*finance\b/i],
  ['news.mongabay.com',/\bmongabay\b/i],
  ['phys.org',/\bphys\s*dot\s*org\b/i],
  ['standard.co.uk',/\b(?:the|evening|london)\s*standard\b/i],
  ['citizen.co.za',/\bthe\s*citizen\b/i],
  ['citizen.digital',/\bcitizen\s*(?:digital|tv)\b/i],
  ['independent.co.uk',/\bthe\s*independent\b/i],
  ['thenews.com.pk',/\bthe\s*news\s*international\b/i],
  ['consequence.net',/\bconsequence\s*(?:of\s*sound|dot\s*net)\b/i]
]);
export function outsideCredit(fields,sources=[]){
  const text=fields.join(' ').normalize('NFKC').replace(/\s+/gu,' ');
  if(media.test(text)||/\b(?:A\.P\.|B\.B\.C\.|C\.N\.N\.|[A-Z][\p{L}-]+(?:\s+[A-Z][\p{L}-]+){0,3}\s+(?:reports?|reported|writes?|wrote|told|confirmed to))\b/u.test(text))return true;
  const flat=text.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  // Catch an outlet's name even if the model changes case or spacing.
  return sources.some(({publisher,kind})=>{
    if(kind==='primary')return false;
    const host=publisher.toLowerCase().replace(/^(?:www|english)\./,'');
    const outlet=outletNames.get(host);
    if(outlet)return outlet.test(text)||(host==='goal.com'&&/\bGOAL\b/.test(text));
    const name=host.split('.')[0].replace(/[^a-z0-9]/g,'');
    return name.length>=4 && flat.includes(name);
  });
}

export function publicProblem(v){
  if(outsideCredit([v.title,v.place,...v.paragraphs.map(p=>p.text),v.why_it_matters],v.sources))
    return 'outside attribution';
  if(v.paragraphs.some(p=>p.refs.length<2)||(v.why_it_matters&&v.why_refs.length<2))
    return 'requires individual credit';
  return '';
}

// Construct the public document by allowlist. No spread of model fields,
// third-party links, quote references, receipts or hidden API metadata.
export function publicItem(v){
  if(publicProblem(v))throw Error('Story is unsuitable for public display.');
  return {id:v.id,share:v.share,title:v.title,summary:v.paragraphs[0].text,
    event_date:v.event_date,place:v.place,category:v.category,countries:v.countries,
    paragraphs:v.paragraphs.map(({text})=>({text})),why_it_matters:v.why_it_matters,
    published_at:v.published_at,publisher:'PTD Today',type:'ai_news',visibility:'public',
    evidence:'source_review_v2',edition};
}
const fields=['id','share','title','summary','event_date','place','category','countries','paragraphs',
              'why_it_matters','published_at','publisher','type','visibility','evidence','edition'];
// Separate desk sign-off from the API publisher. A desk label alone never
// authorizes an article. Pin its exact reviewed text and publication metadata.
const deskRecords=JSON.parse(readFileSync(new URL('./ptd_desk_reviews.json',import.meta.url),'utf8'));
function approvedDeskArticle(v){
  return v.evidence==='desk_review_v1' && deskRecords[v.id]===sourceKey(JSON.stringify(v)) &&
    Array.isArray(v.paragraphs) && v.paragraphs.length===4 &&
    v.paragraphs.every(p=>typeof p?.text==='string'&&p.text.trim().split(/\s+/).length>=22) &&
    v.paragraphs.reduce((n,p)=>n+p.text.trim().split(/\s+/).length,0)>=180 &&
    typeof v.why_it_matters==='string'&&v.why_it_matters.trim().length>=80;
}
export function isOriginal(v){
  return v?.edition===edition && v.type==='ai_news' && v.visibility==='public' && v.publisher==='PTD Today' &&
    (v.evidence==='source_review_v2'||approvedDeskArticle(v)) && Object.keys(v).length===fields.length && fields.every(k=>Object.hasOwn(v,k)) &&
    /^[a-f0-9]{24}$/.test(v.id) && v.share==='/ai-news/'+v.id+'.html' &&
    ['title','place','why_it_matters','category','published_at','event_date'].every(k=>typeof v[k]==='string') &&
    /^\d{4}-\d\d-\d\d$/.test(v.event_date) && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v.published_at) &&
    Array.isArray(v.countries) && v.countries.every(c=>/^[A-Z]{2}$/.test(c)) &&
    Array.isArray(v.paragraphs) && v.paragraphs.length>0 && v.paragraphs.every(p=>p && Object.keys(p).length===1 && typeof p.text==='string') &&
    v.summary===v.paragraphs[0].text && !outsideCredit([v.title,v.place,v.category,...v.paragraphs.map(p=>p.text),v.why_it_matters]);
}

// Rank the best unused articles first. Publishers can cover several distinct
// stories. A cluster with one heavily cited page cannot crowd out every other event.
export function diversePairs(options){
  const pending=options.slice(), ordered=[],used=new Set(),events=[];
  while(pending.length){
    let pick=0,best=-Infinity;
    for(const [index,pair] of pending.entries()){
      const repeated=pair.pages.filter(p=>used.has(p.url)).length;
      const overlap=events.some(old=> {
        const both=[...pair.words].filter(w=>old.has(w)).length;
        return both>=2 && both>=.55*Math.min(pair.words.size,old.size);
      });
      const score=pair.quality-22*repeated-(overlap?32:0);
      if(score>best){pick=index;best=score;}
    }
    const [next]=pending.splice(pick,1);
    ordered.push(next.pages);
    events.push(next.words);
    for(const p of next.pages)used.add(p.url);
  }
  return ordered;
}
