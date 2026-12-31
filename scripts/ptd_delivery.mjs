// Verify what a public reader can fetch. This never calls a model, rebuilds
// the site, changes a publication date or writes to a news feed.
import {execFileSync} from 'node:child_process';
import {readFileSync,appendFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {isDeepStrictEqual} from 'node:util';
import {isOriginal,edition} from './ptd_original.mjs';
import {TARGET,MAX_EDITION,editionDay as day,progress} from './ptd_coverage.mjs';
import {page} from './ptd_verified_news.mjs';

const origin='https://ptdtoday.com',file='data/ptd-ai-news.json';
const {subjects,byCode}=globalThis.PTDCatalog;
// A single unusable row makes the reader reject the whole feed, even when
// the new permalinks work. Check the same catalogue and text constraints.
const readable=item=>isOriginal(item)&&item.title.trim()&&item.summary.trim()&&
  item.paragraphs.every(p=>p.text.trim())&&subjects.includes(item.category)&&
  item.countries.every(code=>byCode.has(code))&&Number.isFinite(Date.parse(item.published_at));
const unique=items=>new Set(items.map(x=>x.id)).size===items.length;
const valid=feed=>feed?.version===1&&feed.public_only===true&&feed.edition===edition&&
  Array.isArray(feed.items)&&feed.items.length>0&&feed.items.every(readable)&&unique(feed.items);

export function addedStories(before,after){
  if(!valid(before)||!valid(after))throw Error('Invalid local edition.');
  const count=after.items.length-before.items.length;
  if(count<1||count>MAX_EDITION||!isDeepStrictEqual(after.items.slice(count),before.items))
    throw Error('Expected an append-only edition with new story IDs.');
  return after.items.slice(0,count);
}

async function download(path){
  const r=await fetch(origin+path,{redirect:'error',cache:'no-store',credentials:'omit',
    signal:AbortSignal.timeout(8500)});
  if(!r.ok)throw Error('Public response unavailable.');
  const chunks=[];
  let bytes=0;
  for await(const chunk of r.body){
    bytes+=chunk.length;
    if(bytes>8000000)throw Error('Public response too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function verifyDelivery(expected,{read=download,now=Date.now()}={}){
  if(!expected.length||!expected.every(readable)||!unique(expected))throw Error('Invalid expected stories.');
  const feed=JSON.parse(await read('/'+file));
  if(!valid(feed)||feed.items.some(x=>Date.parse(x.published_at)>now+300000))throw Error('Invalid live feed.');
  const byId=new Map(feed.items.map(x=>[x.id,x]));
  if(expected.some(x=>!isDeepStrictEqual(byId.get(x.id),x)))throw Error('Live feed is missing the approved edition.');
  // Every live row counted today needs an exact approved local record and a
  // successful page check. A stale checkout must not certify unseen stories.
  const ids=new Set(expected.map(x=>x.id)),today=day(now);
  if(feed.items.some(x=>day(x.published_at)===today&&!ids.has(x.id)))
    throw Error('Unexpected article in the live edition.');
  await Promise.all(expected.map(async item=>{
    const actual=await read(item.share), html=page(item);
    // Ignore CDN additions outside the story. A 200 response, redirect to
    // the homepage or article title alone does not establish delivery.
    const body=html.match(/<article>[\s\S]*?<\/article>/)?.[0];
    if(!body||!actual.includes(body)||!actual.includes('<meta name="ptd-article-id" content="'+item.share+'">'))
      throw Error('Public article does not match approved story.');
  }));
  const state=progress(expected,now);
  return {verified:expected.length,today:state.count,date:state.day,remaining:state.remaining,
    missingTopics:state.missing_topics,missingRegions:state.missing_regions};
}

export async function confirm(expected,{read=download,wait=sleep,delays=[0,5000,10000,20000,30000,30000,30000]}={}){
  for(const delay of delays){
    if(delay)await wait(delay);
    try{return await verifyDelivery(expected,{read});}
    catch{/* Never echo response text into Actions logs. */}
  }
  throw Error('Public confirmation failed. Check the feed and article pages before any retry.');
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const current=process.argv[2]==='--current';
  try{
    if(process.argv.length!==3||(!current&&process.argv[2]!=='--new'))throw Error();
    const local=JSON.parse(readFileSync(file,'utf8'));
    const added=current?local.items.slice(0,1):addedStories(JSON.parse(execFileSync('git',
      ['show','HEAD^:'+file],{encoding:'utf8',maxBuffer:8000000})),local);
    // A fresh article alone doesn't establish that the day's other pages work.
    const expected=[...new Set([...added,...local.items.filter(x=>day(x.published_at)===day(Date.now()))])];
    const result=await confirm(expected,current?{delays:[0,5000,10000]}:{});
    const note='Verified '+result.verified+(current?' existing':' publication-day')+
      ' article page(s) and exact feed records on ptdtoday.com. '+
      result.today+' detailed reviewed article(s) dated '+result.date+' Eastern in the public feed. '+
      result.remaining+' still needed for '+TARGET+'. Missing topics: '+(result.missingTopics.join(', ')||'none')+
      '. Missing regions: '+(result.missingRegions.join(', ')||'none')+'.';
    if(!current&&result.remaining){
      console.log('::error title=PTD Today below daily goal::'+note);
      process.exitCode=1;
    }
    console.log(note);
    if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,note+'\n');
  }catch{
    console.log('::error title=PTD Today delivery::'+(current?'Public baseline unavailable.':
      'Changes were committed but the new public feed or article pages could not be confirmed. Check Pages before retrying.'));
    process.exitCode=1;
  }
}
