// Local packaging for the separately reviewed news desk. No network, model,
// credentials or git writes. Use a private working copy of current main.
// node scripts/ptd_desk.mjs < ../reviewed.json
// stdin: {day: Eastern YYYY-MM-DD, stories: [{title,place,topic,countries,
// event_date,paragraphs:[4 strings],why_it_matters,sources:[{url,date,kind,
// origin: independently reporting organization,note: evidence checked}],
// event_key: stable lowercase kebab-case incident identifier, writer,
// review:{reviewer, approved:true, sections:[5 arrays of one-based source
// numbers, body in order then impact],digest: SHA256(JSON.stringify(the story
// excluding review))}}]}. No evidence or reviewer metadata goes to the site.
// On success stdout gives a NEW directory containing only public changes.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,copyFileSync,mkdtempSync,rmSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {sameNewsEvent} from './ptd_events.mjs';
import {isOriginal,outsideCredit,edition} from './ptd_original.mjs';
import {editionDay,progress,TARGET,MAX_EDITION} from './ptd_coverage.mjs';
import {articleDepth} from './ptd_verified_news.mjs';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const feedPath='data/ptd-ai-news.json', manifestPath='scripts/ptd_desk_reviews.json';
const json=file=>JSON.parse(readFileSync(join(root,file),'utf8'));
const hash=s=>createHash('sha256').update(s).digest('hex');
const nonempty=s=>typeof s==='string' && !!s.trim();
function dated(day,now,maxAge=4){
  assert(/^\d{4}-\d\d-\d\d$/.test(day),'Expected calendar date');
  const t=Date.parse(day);
  assert(t<=now+14*3600000 && t>=now-maxAge*86400000 && new Date(t).toISOString().slice(0,10)===day,
    'Stale or invalid event/source date');
}

export function deskStory(input,now,prior,used){
  const {review,...story}=input;
  const {writer,title,place,topic,countries,event_date,paragraphs,why_it_matters,sources,event_key}=story;
  assert(nonempty(writer)&&nonempty(review?.reviewer)&&writer.trim().toLowerCase()!==review.reviewer.trim().toLowerCase()
    &&review.approved===true&&review.digest===hash(JSON.stringify(story)),'Missing or stale independent approval');
  assert(/^[a-z0-9]+(?:-[a-z0-9]+){2,}$/.test(event_key)&&event_key.length<=140,'Missing event key');
  dated(event_date,now);
  assert(Array.isArray(sources)&&sources.length>=2&&sources.length<=10,'Insufficient reporting');
  const urls=sources.map(s=>{
    const u=new URL(s.url);
    assert(u.protocol==='https:'&&!u.username&&!u.password&&u.pathname.length>1,'Article URL required');
    assert(['primary','reporting'].includes(s.kind)&&nonempty(s.origin)&&nonempty(s.note),'Check source and origin');
    // A decree may predate the day on which it comes into force. It can
    // supplement, but never replace, the two current independent accounts.
    dated(s.date,now,s.kind==='primary'?365:4);
    u.hash='';
    for(const k of [...u.searchParams.keys()])if(/^(utm_|fbclid|gclid)/i.test(k))u.searchParams.delete(k);
    u.searchParams.sort();
    return u.href;
  });
  const fresh=sources.filter(s=>Date.parse(s.date)>=now-4*86400000);
  assert(new Set(fresh.map(s=>s.origin.toLowerCase().trim())).size>=2,'Two recent reports required');
  assert(new Set(urls).size===sources.length,'Repeated source URL');
  assert(Array.isArray(review.sections)&&review.sections.length===5,'All five sections require review');
  for(const refs of review.sections){
    assert(Array.isArray(refs)&&refs.every(i=>Number.isInteger(i)&&i>=1&&i<=sources.length),'Invalid evidence reference');
    const origins=refs.map(i=>sources[i-1].origin.toLowerCase().replace(/[^\p{L}\p{N}]/gu,''));
    const hosts=refs.map(i=>new URL(urls[i-1]).hostname.replace(/^www\./,''));
    assert(new Set(origins.filter(Boolean)).size>=2&&new Set(hosts).size>=2,'Two independent accounts per section required');
  }
  const keys=[hash('event:'+event_key),...urls.map(hash)];
  assert(!keys.some(k=>used.has(k)),'Source or event already used');
  assert(nonempty(title)&&title.length>=20&&title.length<=140&&nonempty(place)&&place.length<=100,'Check title and place');
  assert(globalThis.PTDCatalog.subjects.includes(topic)&&Array.isArray(countries)&&countries.length<=4&&
    new Set(countries).size===countries.length&&countries.every(c=>globalThis.PTDCatalog.byCode.has(c)),'Check topic and country codes');
  assert(Array.isArray(paragraphs)&&paragraphs.length===4&&paragraphs.every(p=>nonempty(p)&&p.length>=55&&p.length<=650)
    &&nonempty(why_it_matters)&&why_it_matters.length<=350,'Invalid article structure');
  const prose=[title,place,topic,...paragraphs,why_it_matters];
  assert(prose.every(p=>p===p.trim()&&!/[\r\n\t]/.test(p))&&!outsideCredit(prose),'Invalid public copy');
  const id=hash([...urls].sort().join('\n')).slice(0,24);
  const row={id,share:'/ai-news/'+id+'.html',title,summary:paragraphs[0],event_date,place,category:topic,countries,
    paragraphs:paragraphs.map(text=>({text})),why_it_matters,published_at:new Date(now).toISOString(),
    publisher:'PTD Today',type:'ai_news',visibility:'public',evidence:'desk_review_v1',edition};
  assert(articleDepth(row),'Story is short or repetitive');
  assert(!prior.some(x=>x.id===id||x.summary===row.summary||sameNewsEvent(row,x)),'Previously covered story');
  for(const key of keys)used.add(key);
  return row;
}

export async function prepareDesk({day,stories},now=Date.now()){
  assert(day===editionDay(now),'Wrong Eastern date');
  const feed=json(feedPath),reviews=json(manifestPath);
  assert(feed.public_only===true&&feed.version===1&&feed.edition===edition&&feed.items.every(x=>isOriginal(x)),
    'Invalid existing feed');
  const {count}=progress(feed.items,now);
  assert(count<TARGET,'Edition already complete');
  assert(Array.isArray(stories)&&stories.length>0&&stories.length<=MAX_EDITION-count,'Invalid supplement size');
  const used=new Set(feed.used_keys),added=[],fingerprints=[];
  for(const story of stories){
    const row=deskStory(story,now,[...added,...feed.items],used);
    assert(!reviews[row.id],'Record already reviewed');
    reviews[row.id]=hash(JSON.stringify(row));
    added.push(row);
  }
  for(const key of used)if(!feed.used_keys.includes(key))fingerprints.push(key);
  const items=[...added,...feed.items];
  const next={...feed,items,used_keys:[...fingerprints,...feed.used_keys].slice(0,400)};
  const dir=mkdtempSync(join(tmpdir(),'ptd-approved-'));
  // Load the actual renderer against a private copy of the updated review
  // manifest. Never change the checked-out feed during validation.
  const stage=mkdtempSync(join(tmpdir(),'ptd-verify-'));
  try{
    for(const p of ['scripts','data','ai-news'])mkdirSync(join(dir,p));
    for(const p of ['scripts','assets'])mkdirSync(join(stage,p));
    const modules=['scripts/ptd_verified_news.mjs','scripts/ptd_delivery.mjs','scripts/ptd_original.mjs',
      'scripts/ptd_briefing.mjs','scripts/ptd_events.mjs','scripts/ptd_pair_rank.mjs','scripts/ptd_coverage.mjs',
      'scripts/ptd_service.mjs','assets/ptd-world.js','assets/ptd-catalog.js'];
    for(const p of modules)copyFileSync(join(root,p),join(stage,p));
    writeFileSync(join(dir,manifestPath),JSON.stringify(reviews,null,2)+'\n');
    copyFileSync(join(dir,manifestPath),join(stage,manifestPath));
    const {page}=await import(pathToFileURL(join(stage,'scripts/ptd_verified_news.mjs')));
    const {addedStories,verifyDelivery}=await import(pathToFileURL(join(stage,'scripts/ptd_delivery.mjs')));
    addedStories(feed,next);
    for(const row of added)writeFileSync(join(dir,row.share),page(row),{flag:'wx'});
    writeFileSync(join(dir,feedPath),JSON.stringify(next)+'\n');
    const links=items.map(x=>'<url><loc>https://ptdtoday.com'+x.share+'</loc><lastmod>'+x.published_at.slice(0,10)+'</lastmod></url>');
    writeFileSync(join(dir,'sitemap-ptd-news.xml'),'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+links.join('')+'</urlset>\n');
    const expected=items.filter(x=>editionDay(x.published_at)===day);
    await verifyDelivery(expected,{now,read:p=>readFileSync(join(added.some(x=>x.share===p)||p==='/'+feedPath?dir:root,p),'utf8')});
    return dir;
  }catch(error){
    rmSync(dir,{recursive:true,force:true});
    throw error;
  }finally{
    rmSync(stage,{recursive:true,force:true});
  }
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  console.log(await prepareDesk(JSON.parse(readFileSync(0,'utf8'))));
}
