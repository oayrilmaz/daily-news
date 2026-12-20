import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {generate as runPipeline,validate,provenance,page,EVIDENCE,DOMAINS} from './ptd_verified_news.mjs';
// Existing tests use the exact-URL hosted review path, with offline technical page fixtures.
const generate=(root,now,ask)=>runPipeline(root,now,ask,getReport);
const now=Date.parse('2026-12-19T18:00:00Z'),a='https://www.bbc.com/news/fixture-library',b='https://www.france24.com/en/fixture-library';
const sources=[{url:a,date:'2026-12-19',kind:'reporting'},{url:b,date:'2026-12-19',kind:'reporting'}];
const draft={title:'Lyon opens a municipal library for local residents',event_date:'2026-12-19',place:'Lyon, France',topic:'Education',countries:['FR'],sources,paragraphs:[{text:'Local residents in Lyon gained access to a new municipal library on Saturday, according to two reports.',refs:[1,2]},{text:'The reports describe a public facility that provides reading space and access to books for the community.',refs:[1,2]}],why_it_matters:'',why_refs:[]};
const seen=new Map([[a,{url:a,title:'New public reading facility in Lyon',opened:true}],[b,{url:b,title:'Lyon residents welcome new library',opened:true}]]);
const good=async(_s,_i,_f,name)=>name==='ptd_research'?{value:{stories:[draft]},seen}:{value:{reviews:[{id:1,approved:true,reason:'verified',checked_source_ids:['D1S1','D1S2']}]},seen};
function root(t){const r=mkdtempSync(join(tmpdir(),'ptd-final-'));t.after(()=>rmSync(r,{recursive:true,force:true}));return r;}
test('search provenance must come from actual completed tool calls',()=>{assert.equal(provenance({output:[{type:'message',content:[{annotations:[{type:'url_citation',url:a}]}]}]}).size,0);assert.equal(provenance({output:[{type:'web_search_call',status:'completed',action:{sources:[{url:a},{url:'https://bbc.com.evil.example/x'}]}},{type:'message',content:[{annotations:[{type:'url_citation',url:b}]}]}]}).size,1);assert(DOMAINS.length<=100);});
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

import {fetchSourcePages} from './ptd_verified_news.mjs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Local invented inputs only. No API requests, publisher pages or real articles.
const firstLines=[
  'Visitors in Lyon were able to borrow books at the city library for the first time this Saturday.',
  'Alongside the collection, a reading room is available to all members of the public and is designed for individual study.',
  'PRIVATE_MARKER This sentence is for the internal reviewer only and must never be published.'
];
const secondLines=[
  'The city of Lyon marked Saturday with the inauguration of a new building devoted to public reading and book loans.',
  'Residents now have a place to read and borrow from the collection, with seating inside the library available during opening hours.'
];
function checked(s,i){
  return {url:s.url,status:'read',date:s.published,heading:i%2?'Readers visit a new building in Lyon':'Lyon adds to its network of reading rooms',
    lines:i%2?secondLines:firstLines};
}
const receipts=xs=>xs.map(checked);
const passageApproval={...approval,supporting_passages:['D1S1.1','D1S2.2']};
const getReport=xs=>xs.map(s=>({url:s.url,status:'layout'}));

test('Python reader and access-policy fixtures offline',()=>{
  const [program,...prefix]=process.platform==='win32'?['py','-3.13']:['python3'];
  const testFile=fileURLToPath(new URL('./test_ptd_source_pages.py',import.meta.url));
  const report=execFileSync(program,[...prefix,'-I','-B',testFile],{
    encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH,...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})}});
  assert.match(report,/page fixtures passed/);
});
test('real child process rejects unknown hosts without making a request',()=>{
  const results=fetchSourcePages([{url:'https://not-a-publisher.invalid/admin',published:'2026-12-19'}]);
  assert.deepEqual(results,[{url:'https://not-a-publisher.invalid/admin',status:'unsafe_url'}]);
});
test('a citation annotation alone cannot introduce a new URL to fetch',()=>{
  const m=provenance({output:[{type:'web_search_call',status:'completed',action:{type:'search',sources:[{url:a}]}},
    {type:'message',content:[{annotations:[{type:'url_citation',url:b},{type:'url_citation',url:a,title:'Added title'}]}]}]});
  assert.equal(m.size,1);assert.equal(m.get(a).title,'Added title');assert(!m.get(a).opened);
});
test('all six links in a three-draft batch are checked even when the hosted reviewer only opens three',async t=>{
  const r=root(t);
  const titles=['Lyon opens a municipal library for local residents','A new rail service links two northern coastal towns',
    'Volunteers complete a riverside garden project in Lille','South coast campus starts its first spring term','Sports club announces junior coaching appointments'];
  const stories=titles.map((title,i)=>({...draft,title,sources:sources.map(s=>({...s,url:s.url+'-'+i}))}));
  const research=stories.flatMap(d=>d.sources).filter((s,i)=>![7,9].includes(i)).map(s=>({url:s.url}));
  const allExpected=stories.slice(0,3).flatMap(s=>s.sources).map(s=>s.url);
  const liveSeen=[allExpected[0],allExpected[2],allExpected[4]];
  const calls=[];
  mockApi(t,body=>{
    calls.push(body);
    if(calls.length===1)return completed({stories},[{type:'search',sources:research}]);
    const input=JSON.parse(body.input[1].content);
    assert.equal(input.drafts.length,3);
    for(const s of input.drafts.flatMap(d=>d.sources))assert(s.passages.length>=2);
    return completed({reviews:[
      {...approval,id:3,approved:false,reason:'unsupported_claim',checked_source_ids:[],supporting_passages:[]},
      {...approval,id:2,checked_source_ids:['D2S1','D2S2'],supporting_passages:[]},
      passageApproval
    ]},liveSeen.map(url=>({type:'open_page',url})));
  });
  let fetched=[];
  const logs=[];t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));
  const result=await runPipeline(r,now,searchAPI,links=>{fetched=links.map(s=>s.url);return receipts(links);});
  assert.deepEqual(fetched,allExpected);
  assert.equal(calls.length,2);
  assert.equal(result.added.length,1);
  assert.equal(result.added[0].title,titles[0]);
  assert.match(logs.join(' '),/URL absent from research evidence \(2\)/);
  assert.match(logs.join(' '),/claim not supported \(1\)/);
  assert.match(logs.join(' '),/review did not identify a supporting passage \(1\)/);
  const published=[...logs,JSON.stringify(result),readFileSync(join(r,result.added[0].share.slice(1)),'utf8'),
      readFileSync(join(r,'data/ptd-ai-news.json'),'utf8'),readFileSync(join(r,'sitemap-ptd-news.xml'),'utf8')].join(' ');
  assert(!published.includes('PRIVATE_MARKER')&&!published.includes('D1S1')&&!published.includes('passages'));
  for(const title of titles.slice(1))assert(!published.includes(title));
  assert.equal(calls[1].tool_choice,'auto');
  assert.equal(calls[1].store,false);
});
test('independent review can use actual page extracts, with zero redundant hosted page opens',async t=>{
  const r=root(t),bodies=[];
  mockApi(t,body=>{
    bodies.push(body);
    if(bodies.length===1)return completed({stories:[draft]},[{type:'search',sources:[{url:a},{url:b}]}]);
    const {drafts}=JSON.parse(body.input[1].content);
    for(const s of drafts[0].sources){
      assert(s.passages.reduce((n,p)=>n+p.text.length,0)<=800);
      assert(s.passages.every(p=>p.id.startsWith(s.source_id+'.')));
    }
    return completed({reviews:[passageApproval]},[]);
  });
  const result=await runPipeline(r,now,searchAPI,receipts);
  assert.equal(result.added.length,1);assert.equal(bodies.length,2);
  assert.deepEqual(result.added[0].sources.map(s=>s.url),[a,b]);
  assert(!JSON.stringify(result.added).includes('PRIVATE_MARKER'));
});
test('unopened source still needs direct evidence. Matching, duplicate or foreign model IDs cannot replace it',async t=>{
  for(const ids of [[],['D1S1.1'],['D1S1.1','D1S1.1'],['D1S1.1','D9S2.1'],['D1S1.1','D1S2.9']]){
    const r=root(t);
    await assert.rejects(runPipeline(r,now,reviewWith({supporting_passages:ids},new Map()),receipts),/passage/);
    assert(!existsSync(join(r,'data/ptd-ai-news.json')));
  }
});
test('an approval cannot transfer tool evidence or passages from one URL to another',async t=>{
  const incomplete=xs=>[checked(xs[0],0),getReport(xs)[1]];
  const records={supporting_passages:['D1S1.1']};
  const firstOnly=new Map([[a,{opened:true}],[b,{opened:false}]]);
  await assert.rejects(runPipeline(root(t),now,reviewWith(records,firstOnly),incomplete),/1\/2 exact.*missing direct page evidence/);
  const secondOnly=new Map([[b,{opened:true}]]);
  const result=await runPipeline(root(t),now,reviewWith(records,secondOnly),incomplete);
  assert.equal(result.added.length,1);
});
test('an explicit rejection overrides complete direct text and tool evidence', async t=>{
  const r=root(t);
  await assert.rejects(runPipeline(r,now,reviewWith({...passageApproval,approved:false,reason:'unsupported_claim'}),receipts),/claim not supported/);
  assert(!existsSync(join(r,'ai-news')));
});
test('two links that disagree on dates, are restricted or unavailable do not trigger a second AI call',async t=>{
  for(const status of ['unsafe_address','access_denied','restricted','robots_denied','robots_unknown','canonical_mismatch','redirect','network','date_mismatch','missing_page']){
    const r=root(t),calls=[];
    const one=async(...args)=>{calls.push(args[3]);return good(...args);};
    await assert.rejects(runPipeline(r,now,one,xs=>[checked(xs[0],0),{url:b,status}]),/Review request skipped/);
    assert.deepEqual(calls,['ptd_research']);assert(!existsSync(join(r,'ai-news')));
  }
});
test('source receipts cannot be substituted, omitted, misdated or blank',async t=>{
  for(const edit of [rows=>rows.slice(1), rows=>[rows[0],rows[0]], rows=>[{...rows[0],date:'2026-12-18'},rows[1]],
    rows=>[{...rows[0],lines:['X']},rows[1]],rows=>[{...rows[0],status:'fake'},rows[1]]]){
    await assert.rejects(runPipeline(root(t),now,good,xs=>edit(receipts(xs))),/direct source check|Direct source check/);
  }
});
test('refuse copied leads and syndicated reports even when the model says yes',async t=>{
  for(const edit of [rows=>[{...rows[0],lines:[draft.paragraphs[0].text,...firstLines]},rows[1]],
    rows=>[{...rows[0],heading:draft.title},rows[1]],
    rows=>[rows[0],{...rows[1],lines:firstLines}]]){
    await assert.rejects(runPipeline(root(t),now,good,xs=>edit(receipts(xs))),/source wording|source text overlap/);
  }
});
test('replay of the screenshot counts with no new page proof is still rejected, previous feed remains byte-identical',async t=>{
  const r=root(t);
  mkdirSync(join(r,'data'));
  const f=join(r,'data/ptd-ai-news.json');
  const previous='{"version":1,"public_only":true,"items":[]}\n';
  writeFileSync(f,previous);
  const d=['Public library built for local readers in Lyon','Hamburg starts a new weekend train service','Melbourne opens a sports centre',
    'French swimmer qualifies for the Olympic finals','Autumn rain finally reaches a dry river valley'].map((title,i)=>({...draft,title,sources:sources.map(s=>({...s,url:s.url+'-'+i}))}));
  const discovery=new Map(d.flatMap(x=>x.sources).filter((s,i)=>![7,9].includes(i)).map(s=>[s.url,{url:s.url}]));
  const opened=new Map(d.slice(0,3).map(x=>[x.sources[0].url,{opened:true}]));
  const ask=async(_s,_i,_f,n)=>n==='ptd_research'?{value:{stories:d},seen:discovery}:
   {value:{reviews:[approval,{...approval,id:2,checked_source_ids:['D2S1','D2S2']},
    {...approval,id:3,reason:'unsupported_claim',approved:false,checked_source_ids:[]}]},seen:opened};
  await assert.rejects(runPipeline(r,now,ask,getReport),/5 drafted, 3 passed.*3\/6 exact.*missing direct page evidence \(2\).*claim not supported \(1\)/);
  assert.equal(readFileSync(f,'utf8'),previous);assert(!existsSync(join(r,'ai-news')));
});
