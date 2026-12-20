import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {generate,validate,provenance,page,EVIDENCE,DOMAINS} from './ptd_verified_news.mjs';
const now=Date.parse('2026-12-19T18:00:00Z'),a='https://www.bbc.com/news/fixture-library',b='https://www.france24.com/en/fixture-library';
const sources=[{url:a,date:'2026-12-19',kind:'reporting'},{url:b,date:'2026-12-19',kind:'reporting'}];
const draft={title:'Lyon opens a municipal library for local residents',event_date:'2026-12-19',place:'Lyon, France',topic:'Education',countries:['FR'],sources,paragraphs:[{text:'Local residents in Lyon gained access to a new municipal library on Saturday, according to two reports.',refs:[1,2]},{text:'The reports describe a public facility that provides reading space and access to books for the community.',refs:[1,2]}],why_it_matters:'',why_refs:[]};
const seen=new Map([[a,{url:a,title:'New public reading facility in Lyon',opened:true}],[b,{url:b,title:'Lyon residents welcome new library',opened:true}]]);
const good=async(_s,_i,_f,name)=>name==='ptd_research'?{value:{stories:[draft]},seen}:{value:{reviews:[{id:1,approved:true,reason:'verified',checked_source_ids:['D1S1','D1S2']}]},seen};
function root(t){const r=mkdtempSync(join(tmpdir(),'ptd-final-'));t.after(()=>rmSync(r,{recursive:true,force:true}));return r;}
test('search provenance must come from actual completed tool calls',()=>{assert.equal(provenance({output:[{type:'message',content:[{annotations:[{type:'url_citation',url:a}]}]}]}).size,0);assert.equal(provenance({output:[{type:'web_search_call',status:'completed',action:{sources:[{url:a},{url:'https://bbc.com.evil.example/x'}]}},{type:'message',content:[{annotations:[{type:'url_citation',url:b}]}]}]}).size,2);assert(DOMAINS.length<=100);});
test('reject invented links, unsupported scenarios, bad dates, one source, repeated source and missing paragraph refs',()=>{assert(validate(draft,seen,[],now));for(const d of [{...draft,title:'Copper availability could affect equipment manufacturers'},{...draft,event_date:'2026-12-25'},{...draft,event_date:'2026-02-30'},{...draft,sources:[sources[0]]},{...draft,sources:[sources[0],{...sources[1],url:'https://www.bbc.com/news/other'}]},{...draft,sources:[sources[0],{...sources[1],url:'https://www.reuters.com/unknown'}]},{...draft,paragraphs:[{...draft.paragraphs[0],refs:[1]},draft.paragraphs[1]]},{...draft,paragraphs:[draft.paragraphs[0],{text:'<script>alert(1)</script> malicious content with a long sentence.',refs:[1]}]}])assert.equal(validate(d,seen,[],now),null);});
test('separate reviewer must actually retrieve all cited URLs; no output on failure',async t=>{const r=root(t);const ask=async(...args)=>{const out=await good(...args);if(args[3]==='ptd_source_review')out.seen=new Map([[a,seen.get(a)]]);return out;};await assert.rejects(generate(r,now,ask),/No independently reviewed/);assert(!existsSync(join(r,'data/ptd-ai-news.json')));});
test('publish approved original article with inline references, sources underneath, permanent URL and owned image',async t=>{const r=root(t),result=await generate(r,now,good);assert.equal(result.added.length,1);const x=result.added[0];assert.equal(x.evidence,EVIDENCE);const h=readFileSync(join(r,x.share.slice(1)),'utf8');assert(h.includes('ptd-article-id'));assert(h.includes('ptd-share-v3.png'));assert(h.includes('href="#source-1"'));assert(h.includes(a));assert(h.includes(b));assert(h.indexOf('Sources</h2>')>h.indexOf(draft.paragraphs[1].text));assert(h.includes('data-ptd-discussion'));assert(!h.includes('fixture-library.png'));assert(readFileSync(join(r,'sitemap-ptd-news.xml'),'utf8').includes(x.share));});
test('preserve previous feed on no approved stories and reject duplicate event',async t=>{const r=root(t);await generate(r,now,good);const f=join(r,'data/ptd-ai-news.json'),before=readFileSync(f,'utf8');await assert.rejects(generate(r,now+1000,good),/No source-grounded drafts/);assert.equal(readFileSync(f,'utf8'),before);});
test('old headline-only items preserved but not marked as new source-reviewed news',async t=>{const r=root(t);mkdirSync(join(r,'data'));const old={id:'a'.repeat(24),share:'/ai-news/'+'a'.repeat(24)+'.html',title:'Earlier report on a different event',published_at:'2026-12-18T12:00:00Z',evidence:'corroborating_headline_metadata',sources:[{url:'https://www.bbc.com/news/other'},{url:'https://www.france24.com/en/other'}]};writeFileSync(join(r,'data/ptd-ai-news.json'),JSON.stringify({version:1,public_only:true,items:[old]}));await generate(r,now,good);const f=JSON.parse(readFileSync(join(r,'data/ptd-ai-news.json')));assert.equal(f.items.length,2);assert.equal(f.items[1].evidence,old.evidence);assert(!readFileSync(join(r,'sitemap-ptd-news.xml'),'utf8').includes(old.share));});

import {searchAPI} from './ptd_verified_news.mjs';
const approval={id:1,approved:true,reason:'verified',checked_source_ids:['D1S1','D1S2']};
function reviewWith(overrides,observed=seen){
  return async(...args)=>args[3]==='ptd_research'?good(...args):
    {value:{reviews:[{...approval,...overrides}]},seen:observed};
}
function mockApi(t, respond){
  const prev=process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY='fake-for-offline-tests';
  t.after(()=>{if(prev===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=prev;});
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    return respond(JSON.parse(options.body));
  });
}
function completed(value,actions){
  return Response.json({status:'completed',output:[
    ...actions.map(action=>({type:'web_search_call',status:'completed',action})),
    {type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}
  ]});
}
test('an explicit editorial rejection reports why and leaves every existing file alone',async t=>{
  const r=root(t);mkdirSync(join(r,'data'));
  const f=join(r,'data/ptd-ai-news.json'),sitemap=join(r,'sitemap-ptd-news.xml');
  const prior='{"version":1,"public_only":true,"items":[]}\n';
  writeFileSync(f,prior);writeFileSync(sitemap,'prior sitemap');
  await assert.rejects(generate(r,now,reviewWith({approved:false,reason:'not_independent'})),/2\/2 exact source URLs.*sources not independent/);
  assert.equal(readFileSync(f,'utf8'),prior);assert.equal(readFileSync(sitemap,'utf8'),'prior sitemap');
  assert(!existsSync(join(r,'ai-news')));
});
test('the same approval with a search-only hit is rejected with an exact page count',async t=>{
  const r=root(t),discovery=provenance({output:[
    {type:'web_search_call',status:'completed',action:{type:'search',sources:[{url:a},{url:b}]}},
    {type:'web_search_call',status:'completed',action:{type:'open_page',url:a}},
    {type:'web_search_call',status:'failed',action:{type:'open_page',url:b}},
    {type:'message',content:[{annotations:[{type:'url_citation',url:b}]}]}
  ]});
  await assert.rejects(generate(r,now,reviewWith({},discovery)),/1\/2 exact source URLs.*missing direct page evidence/);
  assert(!existsSync(join(r,'data/ptd-ai-news.json')));
});
test('a missing, repeated, cross-draft or extra identifier fails even when all URLs were opened',async t=>{
  for(const ids of [[],['D1S1'],['D1S1','D1S1'],['D1S1','D2S2'],['D1S1','D1S2','D1S3'],undefined]){
    await assert.rejects(generate(root(t),now,reviewWith({checked_source_ids:ids})),/mismatched source IDs/);
  }
});
test('inconsistent review verdicts and URL substitutions cannot pass',async t=>{
  await assert.rejects(generate(root(t),now,reviewWith({reason:'unsupported_claim'})),/inconsistent reviewer verdict/);
  const almost=provenance({output:[a,b+'-different'].map(url=>({type:'web_search_call',status:'completed',action:{type:'open_page',url}}))});
  await assert.rejects(generate(root(t),now,reviewWith({},almost)),/missing direct page evidence/);
});
test('an approved story can publish while an unrelated unverified story is held', async t=>{
  const r=root(t), otherSources=sources.map(s=>({...s,url:s.url+'-other'}));
  const other={...draft,title:'Lille introduces weekend buses on two city routes',sources:otherSources};
  const seenBoth=new Map([...seen,...otherSources.map(x=>[x.url,{url:x.url}])]);
  const result=await generate(r,now,async(_system,input,_schema,name)=>{
    if(name==='ptd_research')return {value:{stories:[draft,other]},seen:seenBoth};
    assert.deepEqual(input.drafts[1].sources.map(s=>s.source_id),['D2S1','D2S2']);
    return {value:{reviews:[{...approval,id:2,approved:false,reason:'inaccessible',checked_source_ids:[]},approval]},seen};
  });
  assert.equal(result.added.length,1);assert.equal(result.added[0].title,draft.title);
  assert(!readFileSync(join(r,'data/ptd-ai-news.json'),'utf8').includes(other.title));
});
test('mocked search and separate page-open review use exactly two calls and keep stable original URLs',async t=>{
  const r=root(t),calls=[];
  mockApi(t,body=>{
    calls.push(body);
    if(calls.length===1)return completed({stories:[draft]},[{type:'search',sources:[{url:a},{url:b}]}]);
    return completed({reviews:[{...approval,checked_source_ids:['D1S2','D1S1']}]},[
      {type:'open_page',url:b+'?utm_source=test'},{type:'open_page',url:a}
    ]);
  });
  const result=await generate(r,now);
  assert.equal(result.added.length,1);assert.equal(calls.length,2);
  assert.deepEqual(result.added[0].sources.map(s=>s.url),[a,b]);
  assert(!JSON.stringify(result.added).includes('D1S1'));
  for(const call of calls){
    assert.equal(call.max_output_tokens,10000);assert.equal(call.max_tool_calls,16);
    assert.equal(call.store,false);assert.deepEqual(call.tools[0].filters.allowed_domains,DOMAINS);
    assert.deepEqual(call.include,['web_search_call.action.sources']);
  }
  assert.match(calls[0].input[0].content,/55 to 650/);
  const reviewInput=JSON.parse(calls[1].input[1].content);
  assert.deepEqual(reviewInput.drafts[0].sources.map(s=>[s.source_id,s.url]),[['D1S1',a],['D1S2',b]]);
  assert.deepEqual(calls[1].text.format.schema.properties.reviews.items.properties.checked_source_ids.items.enum,['D1S1','D1S2']);
});
test('the API error path never echoes provider messages or performs a retry',async t=>{
  let calls=0;
  mockApi(t,()=>{calls++;return Response.json({error:{code:'insufficient_quota',message:'PRIVATE_CONTENT'}},{status:429});});
  await assert.rejects(generate(root(t),now),e=>/Research HTTP 429.*quota/.test(e.message)&&!e.message.includes('PRIVATE_CONTENT'));
  assert.equal(calls,1);
});
test('source review reports timeouts and incomplete output without publishing',async t=>{
  let calls=0;
  mockApi(t,()=>{
    if(++calls===1)return completed({stories:[draft]},[{type:'search',sources:[{url:a},{url:b}]}]);
    if(calls===2)return Response.json({status:'incomplete',incomplete_details:{reason:'max_output_tokens'}});
    throw new DOMException('test','TimeoutError');
  });
  const r=root(t);
  await assert.rejects(generate(r,now),/Source review.*token limit/);
  assert(!existsSync(join(r,'ai-news')));
  await assert.rejects(searchAPI('',{},{},'ptd_source_review'),/Source review timed out/);
});
test('a draft failing local checks is withheld before the second API request',async t=>{
  const r=root(t);let calls=0;
  await assert.rejects(generate(r,now,async()=>{
    calls++;
    return {value:{stories:[{...draft,paragraphs:[draft.paragraphs[0],{text:'Too short.',refs:[1]}]}]},seen};
  }),/paragraph format or length/);
  assert.equal(calls,1);assert(!existsSync(join(r,'ai-news')));
});
test('the existing daily ceiling prevents requests once reached',async t=>{
  const r=root(t);mkdirSync(join(r,'data'));
  writeFileSync(join(r,'data/ptd-ai-news.json'),JSON.stringify({version:1,public_only:true,items:[],verified_run_day:'2026-12-19',verified_runs_today:3}));
  assert.equal((await generate(r,now,async()=>assert.fail('unexpected call'))).skipped,true);
});
