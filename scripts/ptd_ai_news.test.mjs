import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {candidates,validateDraft,generate,page} from './ptd_ai_news.mjs';
const {countries,classify}=globalThis.PTDCatalog;
const now=Date.parse('2026-12-19T12:00:00Z'),indexed=new Date(now).toISOString();
const data=[{title:'France opens new public library in Lyon',url:'https://www.bbc.com/news/test-library',via:'gdelt',indexed,countries:['FR']},{title:'New municipal library welcomes readers in Lyon, France',url:'https://www.france24.com/en/test-library',via:'gdelt',indexed,countries:['FR']}];
const draft={title:'Lyon gains a new place for readers',brief:'Reports from France describe the opening of a new library in Lyon.',topic:'Education',countries:['FR'],sources:[1,2]};
const approve=async(_s,_input,_schema,name)=>name==='ptd_drafts'?{stories:[draft]}:{reviews:[{id:1,approved:true,reason:'fixture'}]};
function root(t){const r=mkdtempSync(join(tmpdir(),'ptd-ai-'));t.after(()=>rmSync(r,{recursive:true,force:true}));return r;}
test('all filters and topic branches retained',()=>{assert.equal(countries.length,250);assert(classify({title:'Türkiye plays England in football'}).countries.includes('TR'));assert(classify({title:'Election in Brazil'}).subjects.includes('Politics'));assert(classify({title:'German solar power project'}).subjects.includes('Energy & power'));});
test('research candidates only, unsafe links and duplicate URLs rejected',()=>{const rows=candidates([...data,{...data[0],url:data[0].url+'?utm_source=foo'},{...data[0],url:'javascript:alert(1)'},{...data[0],url:'https://bbc.com/news/old',indexed:'2020-01-01'}],[],now);assert.equal(rows.length,2);assert(rows.every(r=>!r.share));});
test('require independent sources, reject copied text, invalid references, unsupported numbers and places',()=>{const rows=candidates(data,[],now);assert(validateDraft(draft,rows));for(const d of [{...draft,sources:[1]},{...draft,sources:[1,99]},{...draft,title:data[0].title},{...draft,brief:'Reports say the new library will welcome 500 readers each day.'},{...draft,countries:['US']},{...draft,brief:'<script>alert(1)</script> this is an unsafe draft for the website.'}])assert.equal(validateDraft(d,rows),null);assert.equal(validateDraft(draft,rows.map(r=>({...r,publisher:'bbc.com'}))),null);assert.equal(validateDraft(draft,rows.map(r=>({...r,title:data[0].title}))),null);});
test('approved brief only, permanent share URL, branded preview, no source headline or image',async t=>{const r=root(t);const out=await generate(data,r,now,approve);assert.equal(out.added.length,1);const x=out.added[0],p=join(r,x.share.slice(1));const html=readFileSync(p,'utf8');assert(html.includes('https://ptdtoday.com'+x.share));assert(html.includes('https://ptdtoday.com/assets/ptd-share-v3.png'));assert(html.includes('og:image:width'));assert(html.includes('not independently verified'));assert(html.includes('https://www.bbc.com/news/test-library'));assert(!html.includes(data[0].title));assert(!html.includes(data[1].title));assert(!html.includes('<img'));const feed=readFileSync(join(r,'data/ptd-ai-news.json'),'utf8');assert(!feed.includes(data[0].title));await assert.rejects(generate(data,r,now,()=>{throw Error('Unexpected API call')}),/No new briefs approved/);assert.equal(readFileSync(join(r,'data/ptd-ai-news.json'),'utf8'),feed);assert(existsSync(p));});
test('rejected or failed review does not publish or overwrite feed',async t=>{const r=root(t);await assert.rejects(generate(data,r,now,async(_s,_i,_f,n)=>n==='ptd_drafts'?{stories:[draft]}:{reviews:[{id:1,approved:false,reason:'fixture'}]}));assert(!existsSync(join(r,'data/ptd-ai-news.json')));await assert.rejects(generate(data,r,now,async()=>{throw Error('API unavailable')}));assert(!existsSync(join(r,'data/ptd-ai-news.json')));});

const other=[{title:'Canada launches new ferry service in Halifax',url:'https://www.cbc.ca/news/test-ferry',via:'gdelt',indexed,countries:['CA']},{title:'New Halifax ferry route begins operations in Canada',url:'https://www.ctvnews.ca/news/test-ferry',via:'gdelt',indexed,countries:['CA']}];
const otherDraft={title:'Halifax adds an option for ferry passengers',brief:'Reports from Canada describe the start of a ferry service in Halifax.',topic:'Transport',countries:['CA'],sources:[1,2]};
const approveOther=async(_s,_i,_f,n)=>n==='ptd_drafts'?{stories:[otherDraft]}:{reviews:[{id:1,approved:true,reason:'fixture'}]};
test('same UTC day accepts new events and retains existing feed and permalinks',async t=>{
  const r=root(t),first=await generate(data,r,now,approve),f=join(r,'data/ptd-ai-news.json');
  // Simulate the already deployed v1 feed, which has no runs_today field.
  const old=JSON.parse(readFileSync(f,'utf8'));delete old.runs_today;writeFileSync(f,JSON.stringify(old));
  const next=await generate([...data,...other],r,now+60000,approveOther);
  assert.equal(next.added.length,1);const feed=JSON.parse(readFileSync(f,'utf8'));assert.equal(feed.items.length,2);assert.equal(feed.runs_today,2);assert(existsSync(join(r,first.added[0].share.slice(1))));assert.deepEqual(feed.items[1],first.added[0]);
  assert.equal(candidates([...data,...other],feed.items,now+60000).length,0);
});
test('daily publication cap and successful-run cap do not call API',async t=>{
  const r=root(t),first=await generate(data,r,now,approve),f=join(r,'data/ptd-ai-news.json');
  const feed=JSON.parse(readFileSync(f,'utf8'));feed.runs_today=3;writeFileSync(f,JSON.stringify(feed));
  const never=()=>{throw Error('Unexpected API call')};
  assert((await generate(other,r,now,never)).skipped);
  feed.runs_today=1;feed.items=Array.from({length:24},(_,i)=>({...first.added[0],id:i.toString(16).padStart(24,'0'),share:'/ai-news/'+i.toString(16).padStart(24,'0')+'.html'}));writeFileSync(f,JSON.stringify(feed));
  assert((await generate(other,r,now,never)).skipped);
  feed.items.pop();writeFileSync(f,JSON.stringify(feed));
  const last=await generate(other,r,now,async(s,i,f,n)=>{if(n==='ptd_drafts')assert.equal(i.max_stories,1);return approveOther(s,i,f,n);});assert.equal(last.added.length,1);assert.equal(JSON.parse(readFileSync(f,'utf8')).items.length,24);
});
function fillers(n){return Array.from({length:n},(_,i)=>({title:`Fixture headline for ${String.fromCharCode(97+i%26)}${String.fromCharCode(97+Math.floor(i/26))} separate event`,url:`https://fixture-${i}.com/story`,via:'gdelt',indexed,countries:['US']}));}
test('prioritizes likely corroborating reports over isolated headlines',()=>{
  const pair=data.map(x=>({...x,indexed:new Date(now-3600000).toISOString()}));
  const rows=candidates([...fillers(180),...pair],[],now);
  assert.equal(rows.length,120);assert(pair.every(p=>rows.some(r=>r.url===p.url)));
});
test('two bounded research rounds use disjoint sources, fail closed on no approvals',async t=>{
  const r=root(t),seen=new Set();let calls=0;
  await assert.rejects(generate(fillers(180),r,now,async(_s,i,_f,n)=>{assert.equal(n,'ptd_drafts');calls++;for(const x of i.metadata){assert(!seen.has(x.title));seen.add(x.title);}return {stories:[]};}),/No new briefs approved/);
  assert.equal(calls,2);assert.equal(seen.size,180);assert(!existsSync(join(r,'data/ptd-ai-news.json')));
});
test('API error after first publication leaves existing feed unchanged',async t=>{
  const r=root(t);await generate(data,r,now,approve);const f=join(r,'data/ptd-ai-news.json'),before=readFileSync(f,'utf8');
  await assert.rejects(generate(other,r,now,async()=>{throw Error('API unavailable')}));assert.equal(readFileSync(f,'utf8'),before);
});
