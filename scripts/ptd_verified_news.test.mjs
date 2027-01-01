import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {replayEdition as runPipeline,validate,provenance,page,EVIDENCE,DOMAINS} from './ptd_verified_news.mjs';
// Keep fixtures deterministic even inside a live compact publishing slot.
delete process.env.PTD_NEWS_COMPACT;
import './ptd_service.test.mjs';
import './ptd_pair_rank.test.mjs';
// Existing tests use the exact-URL hosted review path, with offline technical page fixtures.
const generate=(root,now,ask=searchAPI)=>runPipeline(root,now,ask,getReport);
const now=Date.parse('2026-12-19T18:00:00Z'),a='https://www.bbc.com/news/fixture-library',b='https://www.france24.com/en/fixture-library';
const sources=[{url:a,date:'2026-12-19',kind:'reporting'},{url:b,date:'2026-12-19',kind:'reporting'}];
const draft={title:'Lyon opens a municipal library for local residents',event_date:'2026-12-19',place:'Lyon, France',topic:'Education',countries:['FR'],sources,paragraphs:[{text:'Local residents in Lyon gained access to a new municipal library on Saturday, with space for reading and research.',refs:[1,2]},{text:'The new public facility provides reading space and access to books for the community.',refs:[1,2]}],why_it_matters:'',why_refs:[]};
const seen=new Map([[a,{url:a,title:'New public reading facility in Lyon',opened:true}],[b,{url:b,title:'Lyon residents welcome new library',opened:true}]]);
const good=async(_s,_i,_f,name)=>name==='ptd_research'?{value:{stories:[draft]},seen}:{value:{reviews:[{id:1,approved:true,reason:'verified',checked_source_ids:['D1S1','D1S2']}]},seen};
function root(t){const r=mkdtempSync(join(tmpdir(),'ptd-final-'));t.after(()=>rmSync(r,{recursive:true,force:true}));return r;}
test('search provenance must come from actual completed tool calls',()=>{assert.equal(provenance({output:[{type:'message',content:[{annotations:[{type:'url_citation',url:a}]}]}]}).size,0);assert.equal(provenance({output:[{type:'web_search_call',status:'completed',action:{sources:[{url:a},{url:'https://bbc.com.evil.example/x'}]}},{type:'message',content:[{annotations:[{type:'url_citation',url:b}]}]}]}).size,1);assert(DOMAINS.length<=100);});
test('reject invented links, unsupported scenarios, bad dates, one source, repeated source and missing paragraph refs',()=>{assert(validate(draft,seen,[],now));for(const d of [{...draft,title:'Copper availability could affect equipment manufacturers'},{...draft,event_date:'2026-12-25'},{...draft,event_date:'2026-02-30'},{...draft,sources:[sources[0]]},{...draft,sources:[sources[0],{...sources[1],url:'https://www.bbc.com/news/other'}]},{...draft,sources:[sources[0],{...sources[1],url:'https://www.reuters.com/unknown'}]},{...draft,paragraphs:[{...draft.paragraphs[0],refs:[1]},draft.paragraphs[1]]},{...draft,paragraphs:[draft.paragraphs[0],{text:'<script>alert(1)</script> malicious content with a long sentence.',refs:[1]}]}])assert.equal(validate(d,seen,[],now),null);});
test('separate reviewer must actually retrieve all cited URLs; no output on failure',async t=>{const r=root(t);const ask=async(...args)=>{const out=await good(...args);if(args[3]==='ptd_source_review')out.seen=new Map([[a,seen.get(a)]]);return out;};await assert.rejects(generate(r,now,ask),/No independently reviewed/);assert(!existsSync(join(r,'data/ptd-ai-news.json')));});
test('publish approved original article without external links and with a permanent URL and owned image',async t=>{const r=root(t),result=await generate(r,now,good);assert.equal(result.added.length,1);const x=result.added[0];assert.equal(x.evidence,EVIDENCE);const h=readFileSync(join(r,x.share.slice(1)),'utf8');assert(h.includes('ptd-article-id'));assert(h.includes('ptd-share-v3.png'));assert(!h.includes('#source-'));assert(!h.includes(a));assert(!h.includes(b));assert(h.includes(draft.paragraphs[1].text));assert(h.includes('data-ptd-discussion'));assert(!h.includes('fixture-library.png'));assert(readFileSync(join(r,'sitemap-ptd-news.xml'),'utf8').includes(x.share));});
test('preserve previous feed on no approved stories and reject duplicate event',async t=>{const r=root(t);await generate(r,now,good);const f=join(r,'data/ptd-ai-news.json'),before=readFileSync(f,'utf8');await assert.rejects(generate(r,now+1000,good),/No source-grounded drafts/);assert.equal(readFileSync(f,'utf8'),before);});
test('reject old feeds until migration without rewriting the original',async t=>{const r=root(t);mkdirSync(join(r,'data'));const old={id:'a'.repeat(24),share:'/ai-news/'+'a'.repeat(24)+'.html',title:'Earlier report on a different event',published_at:'2026-12-18T12:00:00Z',evidence:'corroborating_headline_metadata',sources:[{url:'https://www.bbc.com/news/other'},{url:'https://www.france24.com/en/other'}]};writeFileSync(join(r,'data/ptd-ai-news.json'),JSON.stringify({version:1,public_only:true,items:[old]}));await assert.rejects(generate(r,now,good),/migration/);assert.deepEqual(JSON.parse(readFileSync(join(r,'data/ptd-ai-news.json'))).items,[old]);});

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
  const other={...draft,title:'Lille introduces weekend buses on two city routes',paragraphs:fixtureBody('Lille introduces weekend buses on two city routes'),sources:otherSources};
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
test('a small edition can recover after three incomplete runs',async t=>{
  const r=root(t);mkdirSync(join(r,'data'));
  writeFileSync(join(r,'data/ptd-ai-news.json'),JSON.stringify({version:1,public_only:true,items:[],verified_run_day:'2026-12-19',verified_runs_today:3}));
  const result=await generate(r,now,good);assert.equal(result.added.length,1);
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
  execFileSync(program,[...prefix,'-I','-B',fileURLToPath(new URL('./test_ptd_feeds.py',import.meta.url))],{
    timeout:15000,stdio:'pipe',env:{PATH:process.env.PATH,...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})}});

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
  const stories=titles.map((title,i)=>({...draft,title,paragraphs:fixtureBody(title),sources:sources.map(s=>({...s,url:s.url+'-'+i}))}));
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
    'French swimmer qualifies for the Olympic finals','Autumn rain finally reaches a dry river valley'].map((title,i)=>({...draft,title,paragraphs:fixtureBody(title),sources:sources.map(s=>({...s,url:s.url+'-'+i}))}));
  const discovery=new Map(d.flatMap(x=>x.sources).filter((s,i)=>![7,9].includes(i)).map(s=>[s.url,{url:s.url}]));
  const opened=new Map(d.slice(0,3).map(x=>[x.sources[0].url,{opened:true}]));
  const ask=async(_s,_i,_f,n)=>n==='ptd_research'?{value:{stories:d},seen:discovery}:
   {value:{reviews:[approval,{...approval,id:2,checked_source_ids:['D2S1','D2S2']},
    {...approval,id:3,reason:'unsupported_claim',approved:false,checked_source_ids:[]}]},seen:opened};
  await assert.rejects(runPipeline(r,now,ask,getReport),/5 drafted, 3 passed.*3\/6 exact.*missing direct page evidence \(2\).*claim not supported \(1\)/);
  assert.equal(readFileSync(f,'utf8'),previous);assert(!existsSync(join(r,'ai-news')));
});

import {generate as publish, preflight, runEdition, checkSources, scheduledPrimary, sectionsFor, sectionPlan, selectEdition, productionRequests} from './ptd_verified_news.mjs';

// These exercise the live entry point with no network. The Python fixture
// drives the real parser, robot policies, matching and publisher reader.
function directReport(){
  const [program,...prefix]=process.platform==='win32'?['py','-3.13']:['python3'];
  const testFile=fileURLToPath(new URL('./test_ptd_source_pages.py',import.meta.url));
  return JSON.parse(execFileSync(program,[...prefix,'-I','-B',testFile,'--emit-fixture'],{
    encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH,...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})}
  }));
}
const verifiedFixture=directReport();
function currentReport(){return structuredClone(verifiedFixture);}
const directDraft={...draft,sources:[{page_id:'P1',kind:'reporting'},{page_id:'P2',kind:'reporting'}]};

test('all rotations and recovery use approved hosts, one section per publisher',()=>{
  for(let i=0;i<24;i+=8)for(const backup of [false,true]){
    const at=Date.UTC(2026,11,20,i);
    const sites=sectionsFor(at,backup);
    assert.equal(sites.length,64);
    if(backup)assert.notDeepEqual(sites,sectionsFor(at));
    for(const site of ['mexiconewsdaily.com','agenciabrasil.ebc.com.br','www.graphic.com.gh','www.rnz.co.nz'])
      assert(sites.some(s=>new URL(s).hostname===site));
    assert.equal(sites.length,new Set(sites.map(s=>new URL(s).hostname)).size);
    for(const s of sites){
      const u=new URL(s);
      assert.equal(u.protocol,'https:');
      assert(DOMAINS.some(d=>u.hostname===d||u.hostname.endsWith('.'+d)));
      assert(!u.username&&!u.port&&!u.search&&!u.hash);
    }
  }
});

test('daily national discovery shares the world budget, rotates on retry and is never evidence', async t=>{
  const codes=new Set(),targets=new Set();
  for(let slot=0;slot<3;slot++){
    const at=Date.UTC(2026,11,22,8*slot);
    const {sections,national}=sectionPlan(at);
    assert(sections.includes('https://www.aljazeera.com/news/'));
    assert(sections.includes('https://www.reuters.com/world/'));
    assert.notDeepEqual(national,sectionPlan(at,true).national);
    for(const [url,code] of Object.entries(national)){
      assert(sections.includes(url));
      assert(globalThis.PTDCatalog.byCode.has(code));
      codes.add(code);targets.add(url);
    }
    const dir=root(t);
    let calls=0;
    await assert.rejects(publish(dir,at,()=>{calls++},req=>{
      assert.deepEqual(req.national,national);
      assert(req.domains.length<=64);
      for(const section of sections){
        const host=new URL(section).hostname;
        assert(req.domains.some(domain=>host===domain||host==='www.'+domain));
      }
      return {sites:[],checked:0,pages:[],pairs:[]};
    }),/No usable pair/);
    assert.equal(calls,0);
  }
  assert.equal(codes.size,27);
  assert.equal(targets.size,40);
  assert(DOMAINS.length<=100);
  assert(['US','TR','AU','KE','BD','BR','NG'].every(code=>codes.has(code)));
});
test('country selection preserves the global lead and two distinct approved domestic developments when oversubscribed',()=>{
  const world=Array.from({length:9},(_,i)=>({id:i,countries:['IT','UA'],category:'World affairs'}));
  const local=(code,category='Energy & power')=>({countries:[code],category});
  const tr=local('TR'),ke=local('KE','Health'),sport=local('PT','Sports');
  const all=[...world,sport,tr,local('TR'),ke];
  assert.deepEqual(selectEdition(all,8),[...world.slice(0,6),tr,ke]);
  assert.deepEqual(selectEdition(all,1),[world[0]]);
  assert.deepEqual(selectEdition(world,8),world.slice(0,8));
  assert.deepEqual(selectEdition([ke],8),[ke]);
  assert.equal(all.length,13);
});

test('run 6 status replay: two unsafe URLs and four restricted pages cost zero calls and preserve prior news',async t=>{
  const dir=root(t),logs=[];mkdirSync(join(dir,'data'));
  const prior='{"version":1,"public_only":true,"items":[]}\n';
  const f=join(dir,'data/ptd-ai-news.json');writeFileSync(f,prior);
  writeFileSync(join(dir,'sitemap-ptd-news.xml'),'original');
  let calls=0;
  t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));
  const unavailable=()=>({sites:[{section:sectionsFor(now)[0],counts:{unsafe_url:2,restricted:4}}],
    checked:6,pages:[],pairs:[]});
  await assert.rejects(publish(dir,now,()=>{calls++;},unavailable),/No usable pair.*No AI request made/);
  assert.match(logs.join(' '),/unsafe_url=2 restricted=4/);assert.equal(calls,0);
  assert.equal(readFileSync(f,'utf8'),prior);
  assert.equal(readFileSync(join(dir,'sitemap-ptd-news.xml'),'utf8'),'original');
  assert(!existsSync(join(dir,'ai-news')));
});

test('Python discovery through feed and sitemap uses two bounded requests with no web tools',async t=>{
  const dir=root(t),calls=[],steps=[],logs=[];
  const data=currentReport();
  data.pages[0].lines.push('PRIVATE_MARKER A sentence for the test of private evidence handling only.');
  t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));
  mockApi(t,body=>{
    const name=body.text.format.name;
    calls.push(body);steps.push(name);
    const input=JSON.parse(body.input[1].content);
    assert.equal(body.store,false);assert.equal(body.tools,undefined);
    assert.equal(body.max_output_tokens,10000);
    if(name==='ptd_write_from_sources'){
      assert(!('prior' in input));assert(!JSON.stringify(input).includes('https://'));
      assert.deepEqual(input.candidate_pairs,{P1_P2:['P1','P2']});
      assert.deepEqual(input.event_calendar[0],{date:'2026-12-19',weekday:'Saturday'});
      assert.deepEqual(body.text.format.schema.properties.decisions.required,['P1_P2']);
      assert(body.text.format.schema.properties.decisions.properties.P1_P2.enum.includes('date_unclear'));
      assert.deepEqual(input.pages.map(p=>p.id),['P1','P2']);
      for(const p of input.pages)assert(p.passages.reduce((n,s)=>n+s.text.length,0)<=1800);
      assert.deepEqual(body.text.format.schema.properties.stories.items.properties.sources.items.properties.page_id.enum,['P1','P2']);
      return completed({decisions:{P1_P2:'drafted'},stories:[directDraft]},[]);
    }
    assert.equal(name,'ptd_review_from_sources');
    assert.equal(input.drafts.length,1);
    assert.deepEqual(input.drafts[0].sources.map(s=>s.url),data.pages.map(s=>s.url));
    return completed({reviews:[passageApproval]},[]);
  });
  const result=await publish(dir,now,searchAPI,req=>{steps.push('publisher checks');assert.equal(req.now,new Date(now).toISOString());return data;});
  assert.deepEqual(steps,['publisher checks','ptd_write_from_sources','ptd_review_from_sources']);
  assert.equal(result.added.length,1);
  const item=result.added[0];
  assert.equal(item.evidence,'source_review_v2');
  const html=readFileSync(join(dir,item.share.slice(1)),'utf8');
  assert(data.pages.every(p=>!html.includes(p.url)));
  const feed=readFileSync(join(dir,'data/ptd-ai-news.json'),'utf8');
  assert.equal(JSON.parse(feed).items[0].id,item.id);
  assert.equal(JSON.parse(feed).items[0].edition,'ptd_original_v1');
  assert(!feed.includes('https://')&&!feed.includes('"sources"')&&!feed.includes('"refs"'));
  assert.equal(JSON.parse(feed).used_keys.length,2);
  const xml=readFileSync(join(dir,'sitemap-ptd-news.xml'),'utf8');
  assert(xml.includes(item.share));
  const publicOutput=[feed,html,xml,...logs].join(' ');
  for(const token of ['PRIVATE_MARKER','D1S2.2','possible_wire_credits','candidate_pairs','P1.1'])assert(!publicOutput.includes(token));
  await assert.rejects(publish(dir,now+1000,searchAPI,currentReport),/No usable pair/);
  assert.equal(calls.length,2);assert.equal(readFileSync(join(dir,'data/ptd-ai-news.json'),'utf8'),feed);
});

test('one readable URL, repetition, a common wire or two copies do not trigger any model request',async t=>{
  for(const edit of [
    r=>{r.pairs=[];r.pages.pop();},
    r=>{r.pages[1].section=r.pages[0].section;r.pages[1].url=r.pages[0].url+'-other';},
    r=>{r.pages[0].wires=['AP'];r.pages[1].wires=['Associated Press'];},
    r=>{r.pages[1].lines=r.pages[0].lines;},
    r=>{r.pages[1].heading=r.pages[0].heading;},
    r=>{r.pages[1].date='2026-12-15';},
    r=>{r.pages[0].section='https://www.euronews.com/business';r.pages[0].url='https://www.euronews.com/story/example';r.pages[1].section='https://www.africanews.com/news/';r.pages[1].url='https://www.africanews.com/story/example';}
  ]){
    const report=currentReport();edit(report);
    await assert.rejects(publish(root(t),now,()=>assert.fail('AI request'),()=>report),/No usable pair/);
  }
});

test('unknown host, missing body, wrong section, date, access status or forged index cannot reach writer',async t=>{
  for(const edit of [
    r=>{r.pages[0].url='https://user.aa.com.tr/unknown';},
    r=>{r.pages[0].section='https://www.aa.com.tr/unlisted';},
    r=>{r.pages[1].lines=[];},
    r=>{r.pages[0].date='2026-12-22';},
    r=>{r.pages[0].status='restricted';},
    r=>{r.pairs=[[0,1000]];},
    r=>{r.pages[1].url=r.pages[0].url;},
  ]){
    const report=currentReport();edit(report);
    await assert.rejects(publish(root(t),now,()=>assert.fail('unexpected model request'),()=>report),
      /Invalid publisher page|incomplete article|Invalid discovery/);
  }
});

test('one invented page ID, an unpaired selection or unsupported draft cannot cause a review charge',async t=>{
  for(const ids of [['P1','P3'],['P1','P1'],['P2','P1'],['P2']]){
    let calls=0;const dir=root(t);
    const bad={...directDraft,sources:ids.map(page_id=>({kind:'reporting',page_id}))};
    await assert.rejects(publish(dir,now,()=>{calls++;return {value:{decisions:{P1_P2:'drafted'},stories:[bad]}};},currentReport),/unrecognized evidence pair/);
    assert.equal(calls,1);assert(!existsSync(join(dir,'ai-news')));
  }
});

test('independent review still rejects mismatched, unsupported or absent source evidence',async t=>{
  for(const record of [{...passageApproval,approved:false,reason:'unsupported_claim'},
    {...passageApproval,checked_source_ids:['D2S1','D1S2']},
    {...passageApproval,supporting_passages:['D1S1.1']},approval]){
    const dir=root(t);
    const ask=async (_sys,_input,_format,name)=>name==='ptd_write_from_sources'?
      {value:{decisions:{P1_P2:'drafted'},stories:[directDraft]}}:{value:{reviews:[record]},seen:new Map(verifiedFixture.pages.map(p=>[p.url,{opened:true}]))};
    await assert.rejects(publish(dir,now,ask,currentReport),/No independently reviewed drafts approved/);
    assert(!existsSync(join(dir,'data/ptd-ai-news.json')));
  }
});

test('a valid pair survives an unrelated invalid draft and a denied third source',async t=>{
  const dir=root(t);
  const wrong={...directDraft,sources:[directDraft.sources[0],{page_id:'P9',kind:'reporting'}]};
  const ask=async(_s,i,_f,n)=>{
    if(n==='ptd_write_from_sources')return {value:{decisions:{P1_P2:'drafted'},stories:[wrong,directDraft]}};
    assert.equal(i.drafts.length,1);
    return {value:{reviews:[passageApproval]}};
  };
  const edition=await publish(dir,now,ask,currentReport);
  assert.equal(edition.added.length,1);assert.equal(edition.added[0].title,draft.title);
});

test('the daily cap prevents discovery and the underlying API function performs one request',async t=>{
  const dir=root(t);mkdirSync(join(dir,'data'));
  const file=join(dir,'data/ptd-ai-news.json');
  await generate(dir,now,good);
  const feed=JSON.parse(readFileSync(file));
  feed.items=Array.from({length:24},(_,i)=>{
    const id=i.toString(16).padStart(24,'0');
    return {...feed.items[0],id,share:'/ai-news/'+id+'.html'};
  });
  writeFileSync(file,JSON.stringify(feed));
  assert((await publish(dir,now,()=>assert.fail('unexpected model call'),()=>assert.fail('unexpected source read'))).skipped);
  let calls=0;
  mockApi(t,()=>{calls++;return Response.json({error:{code:'rate_limit_exceeded',message:'PRIVATE_MARKER'}},{status:429});});
  await assert.rejects(publish(root(t),now,searchAPI,currentReport),
    e=>/Drafting HTTP 429/.test(e.message)&&!e.message.includes('PRIVATE_MARKER'));
  assert.equal(calls,1);
});

function fixtureBody(title){
  return [{text:title+'. The services described in this fictional test item were confirmed on Saturday by the local authority.',refs:[1,2]}];
}
function sampleReport(count=16){
  const sections=sectionsFor(now);
  const pages=Array.from({length:count},(_,i)=>{
    const section=sections[i%sections.length];
    return {...structuredClone(verifiedFixture.pages[i%2]),section,url:new URL('/story/fixture-'+i,section).href};
  });
  return {sites:[],pages,checked:Math.max(count,25),pairs:[[0,1],[2,3],[4,5],[6,7]]};
}

test('25 checks, 16 readable, 8 selected, four withheld pairs: explain reasons without a second call or write',async t=>{
  const dir=root(t),logs=[];
  mkdirSync(join(dir,'data'));
  const feed=join(dir,'data/ptd-ai-news.json'),xml=join(dir,'sitemap-ptd-news.xml');
  const old='{"version":1,"public_only":true,"items":[]}\n';
  writeFileSync(feed,old);writeFileSync(xml,'original');
  const report=sampleReport();
  report.pages[0].heading='PRIVATE_MARKER';
  t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));
  let calls=0;
  const ask=(_s,input,schema,name)=>{
    calls++;
    assert.equal(name,'ptd_write_from_sources');
    assert.equal(input.pages.length,8);
    assert.deepEqual(schema.properties.decisions.required,['P1_P2','P3_P4','P5_P6','P7_P8']);
    return {value:{decisions:{P1_P2:'different_event',P3_P4:'date_unclear',P5_P6:'dependent_reporting',
      P7_P8:'date_unclear'},stories:[]}};
  };
  await assert.rejects(publish(dir,now,ask,()=>report),/4 pairs.*different events \(1\).*event date unclear \(2\).*shared or unproven independent reporting \(1\).*No review requested/);
  const output=logs.join('\n');
  assert.equal(calls,1);
  assert.match(output,/25 article checks, 16 readable pages, 8 usable pages, 4 candidate pairs/);
  assert.equal(logs.filter(line=>line.startsWith('Writer ')).length,4);
  assert(!output.includes('PRIVATE_MARKER')&&!output.includes('https://'));
  assert.equal(readFileSync(feed,'utf8'),old);assert.equal(readFileSync(xml,'utf8'),'original');
  assert(!existsSync(join(dir,'ai-news')));
});

test('untrusted, missing, extra and contradictory pair decisions fail closed without leaking output',async t=>{
  const logs=[];
  t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));
  for(const [decisions,stories] of [
    [undefined,[]],[{P1_P2:'PRIVATE_MARKER'},[]],[{P1_P2:'drafted'},[]],
    [{P1_P2:'drafted',P1_P3:'drafted'},[directDraft]],[{P1_P2:'different_event'},[directDraft]]
  ]){
    const dir=root(t);
    let calls=0;
    await assert.rejects(publish(dir,now,()=>{calls++;return {value:{decisions,stories}};},currentReport),
      /invalid per-pair|marked a pair drafted|unrecognized evidence pair/);
    assert.equal(calls,1);assert(!existsSync(join(dir,'ai-news')));
  }
  const report=sampleReport(8);
  const bad={P1_P2:'drafted',P3_P4:'different_event',P5_P6:'date_unclear',P7_P8:'stale'};
  await assert.rejects(publish(root(t),now,()=>({value:{stories:[],decisions:bad}}),()=>report),/marked a pair drafted/);
  assert(!logs.some(line=>line.startsWith('PTD held pairs v1 ')));
  assert(!logs.join('').includes('PRIVATE_MARKER'));
});

test('a later dated passage reaches the independent reviewer exactly, with no writer verdict or raw evidence published',async t=>{
  const report=currentReport(),dir=root(t);
  const marker='PRIVATE_MARKER On Saturday, December 19, the Lyon library opened for lending and reading.';
  const filler='Children came to the neighborhood with school friends to study inside the recently constructed building. ';
  report.pages[0].lines=[report.pages[0].lines[0],...Array.from({length:8},(_,i)=>filler.repeat(3)+i),marker];
  let calls=0,packets;
  const ask=(_s,input,schema,name)=>{
    calls++;
    if(name==='ptd_write_from_sources'){
      packets=input.pages.map(p=>p.passages.map(x=>x.text));
      assert(packets[0].includes(marker));
      assert(packets[0].join('').length<=1800);
      return {value:{decisions:{P1_P2:'drafted'},stories:[directDraft]}};
    }
    assert.equal(name,'ptd_review_from_sources');
    assert(!('decisions' in input)&&!('candidate_pairs' in input));
    const {sources}=input.drafts[0];
    for(const [i,s] of sources.entries()){
      const read=s.passages.map(p=>p.text);
      assert.deepEqual(read.filter(text=>packets[i].includes(text)),packets[i]);
      assert.deepEqual(read,report.pages[i].lines);
    }
    assert(sources[0].passages.length>packets[0].length);
    const key=sources[0].passages.find(p=>p.text===marker).id;
    assert(schema.properties.reviews.items.properties.supporting_passages.items.enum.includes(key));
    return {value:{reviews:[{...passageApproval,supporting_passages:[key,'D1S2.1']}]}};
  };
  const result=await publish(dir,now,ask,()=>report);
  assert.equal(calls,2);assert.equal(result.added.length,1);
  const html=readFileSync(join(dir,result.added[0].share.slice(1)),'utf8');
  assert(!html.includes('PRIVATE_MARKER'));
  assert(!readFileSync(join(dir,'data/ptd-ai-news.json'),'utf8').includes('PRIVATE_MARKER'));
});

test('the larger direct evidence budget fits twelve distinct pairs with at least two passages each',async t=>{
  const report=sampleReport(24);
  report.pairs=Array.from({length:12},(_,i)=>[2*i,2*i+1]);
  for(const p of report.pages){
    p.lines=[p.lines[0].padEnd(470,'x'),p.lines[1].padEnd(413,'x'),'Further context on the opening.'.padEnd(510,'x')];
  }
  let calls=0;
  const ask=(_s,input)=>{
    calls++;
    assert.equal(input.max_stories,12);
    assert.equal(input.pages.length,24);
    assert(input.pages.every(p=>p.passages.length>=2));
    assert(input.pages.flatMap(p=>p.passages).map(p=>p.text).join('').length<=32000);
    return {value:{stories:[],decisions:Object.fromEntries(Object.keys(input.candidate_pairs).map(k=>[k,'date_unclear']))}};
  };
  await assert.rejects(publish(root(t),now,ask,()=>report),/event date unclear/);
  assert.equal(calls,1);
});

test('two valid drafts and four read pages can still be withheld with separate private review reasons',async t=>{
  const report=sampleReport(4);
  report.pairs=[[0,1],[2,3]];
  const dir=root(t),logs=[],calls=[];
  const prior='{"version":1,"public_only":true,"items":[]}\n';
  const feed=join(dir,'data/ptd-ai-news.json');
  mkdirSync(join(dir,'data'));writeFileSync(feed,prior);
  const other={...directDraft,title:'Rouen adds electric buses to two routes near the port',place:'Rouen, France',
    paragraphs:[{text:'The transit authority in Rouen put electric buses into service on Saturday on two routes near the port.',refs:[1,2]},
      {text:'Service on the first route runs between the railway station and the riverfront market.',refs:[1]}],
    sources:[{page_id:'P3',kind:'reporting'},{page_id:'P4',kind:'reporting'}]};
  for(const [i,p] of report.pages.entries()){
    if(i>=2){
      p.heading=i===2?'Electric fleet enters service in Rouen':'New public transit vehicles for Normandy';
      p.lines=i===2?['A pair of transit routes in Rouen served passengers with electric buses for the first time on Saturday.',
        'The first bus took riders from the train station toward the riverfront market in time for early shopping.']:
        ['Saturday marked a change for passengers who ride two bus lines in Rouen, both of which now have electric vehicles.',
        'Residents gathered near the port before the first two buses left the depot, a witness told the local newspaper.'];
    }
    for(let j=0;j<9;j++)p.lines.push('PRIVATE_'+i+'_'+j+' '+('Notes for article '+i+' about the location of the opening and its history. ').repeat(5));
    p.lines.push('PRIVATE_'+i+'_end Correction. A witness disputed the initial report about when the opening took place.');
  }
  t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));
  let cards;
  const ask=(_s,input,fmt,name)=>{
    calls.push(name);
    if(name==='ptd_write_from_sources'){
      cards=input.pages;
      return {value:{decisions:{P1_P2:'drafted',P3_P4:'drafted'},stories:[directDraft,other]}};
    }
    assert.equal(input.drafts.length,2);
    const cited=input.drafts.flatMap(s=>s.sources);
    assert.equal(cited.length,4);
    assert(cited.flatMap(s=>s.passages).map(x=>x.text).join('').length<=16000);
    for(const [i,s] of cited.entries()){
      assert.equal(s.url,report.pages[i].url);
      assert(s.passages.every(p=>report.pages[i].lines.includes(p.text)));
      assert(s.passages.some(p=>p.text.includes('PRIVATE_'+i+'_end')));
      assert(cards[i].passages.every(p=>s.passages.some(q=>q.text===p.text)));
      assert(s.passages.length>cards[i].passages.length);
    }
    return {value:{reviews:[
      {id:2,approved:false,reason:'insufficient_context',checked_source_ids:['D2S1','D2S2'],supporting_passages:[]},
      {id:1,approved:false,reason:'not_independent',checked_source_ids:['D1S1','D1S2'],supporting_passages:[]}
    ]}};
  };
  await assert.rejects(publish(dir,now,ask,()=>report),/2 drafted, 2 passed.*4\/4 exact.*sources not independent \(1\).*source context insufficient \(1\)/);
  assert.deepEqual(calls,['ptd_write_from_sources','ptd_review_from_sources']);
  assert(logs.includes('Reviewer P1_P2. sources not independent.'));
  assert(logs.includes('Reviewer P3_P4. source context insufficient.'));
  assert(logs.includes('PTD held pairs v1 '+pairFingerprint(report.pages[0],report.pages[1])));
  assert(!logs.includes('PTD held pairs v1 '+pairFingerprint(report.pages[2],report.pages[3])));
  assert(!logs.join('').includes('PRIVATE_'));
  assert.equal(readFileSync(feed,'utf8'),prior);
  assert(!existsSync(join(dir,'ai-news'))&&!existsSync(join(dir,'sitemap-ptd-news.xml')));
});

test('a pair with a shared agency is screened before drafting while another pair remains eligible',async t=>{
  const report=sampleReport(4);
  report.pairs=[[0,1],[2,3]];
  report.pages[0].wires=['Reuters'];report.pages[1].wires=['Reuters'];
  const dir=root(t),calls=[];
  const ask=(_s,input,fmt,name)=>{
    calls.push(name);
    if(name==='ptd_write_from_sources'){
      assert.deepEqual(input.pages.map(p=>p.publisher),['euronews.com','aa.com.tr']);
      return {value:{decisions:{P1_P2:'drafted'},stories:[directDraft]}};
    }
    assert.deepEqual(input.drafts[0].sources.map(p=>p.url),report.pages.slice(2).map(p=>p.url));
    return {value:{reviews:[passageApproval]}};
  };
  const result=await publish(dir,now,ask,()=>report);
  assert.equal(calls.length,2);assert.equal(result.added.length,1);
  assert.deepEqual(result.added[0].sources.map(p=>p.url),report.pages.slice(2).map(p=>p.url));
});

test('full batch review retains the cited evidence under the total limit and never mixes pages',async t=>{
  const report=sampleReport(16);
  report.pairs=Array.from({length:8},(_,i)=>[2*i,2*i+1]);
  const titles=['Lyon opens a public library','Rennes completes repairs on an old theatre',
    'Rouen introduces a tram service','Marseille unveils transport plan',
    'Paris expands cycle lane network','Amiens holds annual music festival',
    'Lille launches language course','Chartres unveils restored church windows'];
  for(const [i,p] of report.pages.entries()){
    for(let n=0;n<10;n++)p.lines.push(('Text'+i+' appended in paragraph '+n+' from fixture '+i+'. ').repeat(7));
  }
  let before;
  const ask=(_s,input,_schema,name)=>{
    if(name==='ptd_write_from_sources'){
      before=input.pages;
      const stories=titles.map((title,i)=>({...directDraft,title,paragraphs:fixtureBody(title),sources:[1,2].map(j=>({page_id:'P'+(2*i+j),kind:'reporting'}))}));
      return {value:{stories,decisions:Object.fromEntries(Object.keys(input.candidate_pairs).map(key=>[key,'drafted']))}};
    }
    const sources=input.drafts.flatMap(d=>d.sources);
    assert.equal(sources.length,16);
    assert(sources.flatMap(s=>s.passages).map(p=>p.text).join('').length<=32000);
    sources.forEach((s,i)=>{
      assert(s.passages.every(p=>report.pages[i].lines.includes(p.text)));
      assert(before[i].passages.every(p=>s.passages.some(q=>q.text===p.text)));
    });
    return {value:{reviews:input.drafts.map(d=>({id:d.id,approved:false,reason:'insufficient_context',
      checked_source_ids:d.sources.map(s=>s.source_id),supporting_passages:[]}))}};
  };
  await assert.rejects(publish(root(t),now,ask,()=>report),/source context insufficient \(8\)/);
});

import {outsideCredit,isOriginal,diversePairs,sourceKey} from './ptd_original.mjs';
test('original edition rejects credit-dependent, attributed or linked copy even after a positive model verdict',async t=>{
  const dir=root(t);
  for(const example of ['The Associated Press reported a vote in Washington','As reported by Reuters',
    'According to Al Jazeera','Bloomberg Television','CNBC','click at news.example.com','The Guardian',
    'Sky Sports','Korea Herald','Rｅｕｔｅｒｓ','NBC News','The Japan Times','CBC','See [1]','www.test.net','Stack Exchange']){
    assert(outsideCredit([example]),example);
  }
  assert(!outsideCredit(['The Senate recorded 56 votes in favor of advancing the annual defense bill on Sunday.']));
  for(const extra of [{...draft.paragraphs[1],refs:[1]},
                      {...draft.paragraphs[1],text:'The Associated Press reported additional details about the celebrations in the French city.'}]){
    const item={...draft,paragraphs:[draft.paragraphs[0],extra]};
    const ask=async(s,i,f,n)=>n==='ptd_research'?{value:{stories:[item]},seen}:good(s,i,f,n);
    await assert.rejects(generate(dir,now,ask),/outside attribution|requires individual credit/);
    assert(!existsSync(join(dir,'data/ptd-ai-news.json')));
  }
});
test('one fully corroborated paragraph can stand alone, uses two calls, and only safe text reaches the public edition',async t=>{
  const dir=root(t);
  const report=currentReport();
  const short={...directDraft,paragraphs:[draft.paragraphs[0]],third_party:'secret',video:'https://youtu.be/forbidden'};
  let calls=0;
  const ask=async(_s,_i,_f,name)=>{
    calls++;
    return name==='ptd_write_from_sources'?{value:{decisions:{P1_P2:'drafted'},stories:[short]}}:{value:{reviews:[passageApproval]}};
  };
  await publish(dir,now,ask,()=>report);
  assert.equal(calls,2);
  const feed=JSON.parse(readFileSync(join(dir,'data/ptd-ai-news.json'),'utf8'));
  assert.equal(feed.edition,'ptd_original_v1');
  assert(isOriginal(feed.items[0]));
  assert(!isOriginal({...feed.items[0],sources:[]}));
  assert(!isOriginal({...feed.items[0],paragraphs:[{text:'Reuters published a report.'}]}));
  assert.deepEqual(feed.used_keys,report.pages.map(p=>sourceKey(p.url)));
  assert.deepEqual(feed.items[0].paragraphs,[{text:draft.paragraphs[0].text}]);
  assert(!JSON.stringify(feed).includes('youtu')&&!JSON.stringify(feed).includes('secret'));
  const html=readFileSync(join(dir,feed.items[0].share.slice(1)),'utf8');
  assert(!/href="#source|ptd-cite|ptd-sources|publisher|https?:\/\/(?!ptdtoday\.com\/)/i.test(html));
  const again=async req=>{assert.deepEqual(req.exclude_keys,feed.used_keys);return report;};
  await assert.rejects(publish(dir,now+1000,ask,again),/No usable pair/);
  assert.equal(calls,2);
});
test('many repetitive candidates do not crowd out distinct events or reuse articles in the first selection',()=>{
  const choice=(ids,words,quality)=>({pages:ids.map(url=>({url})),words:new Set(words),quality});
  const cluster=Array.from({length:24},(_,n)=>choice(['anchor','repeat'+n],['common','event','local'],8));
  const other=Array.from({length:7},(_,n)=>choice(['left'+n,'right'+n],['independent'+n,'tram'+n],6));
  const order=diversePairs([...cluster,...other]);
  assert.equal(new Set(order.slice(0,8).flat().map(x=>x.url)).size,16);
  assert.equal(order.length,31);
});
function threeAccounts(){
  const report=sampleReport(3);
  report.pairs=[[0,1],[0,2]];
  report.pages[2].heading='First borrowers visit a new municipal building in Lyon';
  report.pages[2].lines=[
    'At a library in Lyon on Saturday our correspondent saw the first local residents checking out books.',
    'Lending began when the municipal library opened to the public for the first time. Rows of desks were set aside for reading and research.'
  ];
  return report;
}
function decide(d,reason){
  return {id:d.id,approved:reason==='verified',reason,checked_source_ids:d.sources.map(s=>s.source_id),
    supporting_passages:d.sources.map(s=>s.passages[0].id)};
}
function pairTest(t,report=threeAccounts(),{action='corroborates',reasons=['not_independent','verified'],edit=()=>{}}={}){
  const dir=root(t),stats={},calls=[],drafts=[];
  const ask=(_s,input,schema,name)=>{
    calls.push(name);
    if(name==='ptd_write_from_sources'){
      const id=n=>input.pages.find(p=>p.heading===report.pages[n].heading).id;
      const pair=[id(0),id(1)];
      const decisions=Object.fromEntries(Object.keys(input.candidate_pairs).map(k=>[k,k===pair.join('_')?'drafted':action]));
      assert(schema.properties.decisions.properties[pair.join('_')].enum.includes('corroborates'));
      return {value:{decisions,stories:[{...directDraft,sources:pair.map(page_id=>({page_id,kind:'reporting'}))}]}};
    }
    assert.equal(name,'ptd_review_from_sources');
    assert(!input.decisions&&!input.candidate_pairs);
    drafts.push(...input.drafts);
    assert.equal(drafts.length,reasons.length);
    const reviews=drafts.map((d,i)=>decide(d,reasons[i]));
    edit(reviews);
    return {value:{reviews:reviews.reverse()}};
  };
  return {dir,calls,stats,drafts,run:()=>publish(dir,now,ask,()=>report,stats)};
}

test('one draft rejected for dependence can use a fully verified third account in the same review',async t=>{
  const report=threeAccounts();
  const x=pairTest(t,report);
  const {added}=await x.run();
  assert.deepEqual(x.calls,['ptd_write_from_sources','ptd_review_from_sources']);
  assert.equal(added.length,1);
  assert.equal(x.stats.approved,1);assert.equal(x.stats.extra_pairs,1);
  assert.equal(x.stats.dependent,1);
  const [base,other]=x.drafts;
  assert.equal(base.title,other.title);assert.equal(base.event_group,other.event_group);
  assert.equal(base.sources[0].url,other.sources[0].url);
  assert.notEqual(base.sources[0].source_id,other.sources[0].source_id);
  const urls=[report.pages[0].url,report.pages[2].url];
  assert.deepEqual(added[0].sources.map(p=>p.url),urls);
  const raw=readFileSync(join(x.dir,'data/ptd-ai-news.json'),'utf8'),feed=JSON.parse(raw);
  assert.deepEqual(feed.used_keys,urls.map(sourceKey));assert.equal(feed.items.length,1);
  const html=readFileSync(join(x.dir,added[0].share.slice(1)),'utf8');
  assert(!report.pages.some(p=>raw.includes(p.url)||html.includes(p.url)));
  assert(!/correspondent|event_group|checked_source_ids|corroborates|D2S1/.test(raw+html));
});

test('two verified pairs produce just one article and retain the primary pair',async t=>{
  const report=threeAccounts();
  const x=pairTest(t,report,{reasons:['verified','verified']});
  const {added}=await x.run();
  assert.equal(added.length,1);
  assert.deepEqual(added[0].sources.map(s=>s.url),report.pages.slice(0,2).map(p=>p.url));
  assert.equal(x.calls.length,2);
});

test('a hold on all pairs, material disagreement or a borrowed receipt cannot be overridden',async t=>{
  for(const options of [
    {reasons:['not_independent','not_independent']},
    {reasons:['not_independent','insufficient_context']},
    {reasons:['unsupported_claim','verified']},
    {reasons:['verified','date_mismatch']},
    {reasons:['duplicate','verified']},
    {edit:reviews=>reviews[1].supporting_passages[0]='D1S1.1'},
    {edit:reviews=>reviews[1].checked_source_ids[0]='D1S1'},
    {edit:reviews=>reviews.pop()}
  ]){
    const x=pairTest(t,threeAccounts(),options);
    const path=join(x.dir,'data/ptd-ai-news.json');
    mkdirSync(join(x.dir,'data'));
    const old='{"version":1,"public_only":true,"items":[]}\n';
    writeFileSync(path,old);
    await assert.rejects(x.run(),/No independently reviewed drafts approved|Incomplete source review/);
    assert.equal(x.calls.length,2);
    assert.equal(readFileSync(path,'utf8'),old);
    assert(!existsSync(join(x.dir,'ai-news')));
  }
});

test('no extra pair without writer confirmation, matching body text and a distinct upstream supplier',async t=>{
  for(const mode of ['no_third','different_event','duplicate','conflict','dependent_reporting','stale','wrong_body','same_wire','copy']){
    const report=threeAccounts();
    if(mode==='no_third')report.pairs.pop();
    if(mode==='same_wire')report.pages[2].wires=['Associated Press']; // The omitted original is AP.
    if(mode==='copy')report.pages[2].lines=report.pages[1].lines;
    if(mode==='wrong_body')report.pages[2].lines=[
      'Landslides blocked a busy highway in the Andes, forcing trucks to take a circuitous path through mountain passes.',
      'Officials began clearing rock and mud using heavy machinery while workers redirected traffic around the affected area.'];
    const action=['no_third','wrong_body','copy','same_wire'].includes(mode)?'corroborates':mode;
    const x=pairTest(t,report,{action,reasons:['not_independent']});
    await assert.rejects(x.run(),/sources not independent \(1\)/);
    assert.equal(x.stats.extra_pairs,0);assert.equal(x.stats.dependent,1);
    assert.equal(x.stats.approved,0);assert.equal(x.calls.length,2);
    assert(!existsSync(join(x.dir,'data/ptd-ai-news.json')));
  }
});

test('three accounts stay within the shared text limit without losing any chosen passages',async t=>{
  const report=threeAccounts();
  for(const [i,p] of report.pages.entries()){
    for(let j=0;j<10;j++)p.lines.push(('Archive '+i+' record '+j+' for reviewer '+i+' contains extra information '+i+'. ').repeat(7));
  }
  const x=pairTest(t,report);
  await x.run();
  const pages=x.drafts.flatMap(d=>d.sources);
  assert.equal(pages.length,4);
  assert(pages.flatMap(p=>p.passages.map(l=>l.text)).join('').length<=16000);
  for(const p of pages)assert(p.passages.every(l=>report.pages.find(a=>a.url===p.url).lines.includes(l.text)));
});

test('two distinct verified developments appear in a single edition, in one writer and one review request',async t=>{
  const report=sampleReport(4);
  report.pairs=[[0,1],[2,3]];
  const additional={...directDraft,title:'Rouen opens two electric bus routes in the city centre',place:'Rouen, France',
    paragraphs:[{text:'On Saturday two electric bus routes opened in Rouen, connecting the railway station and the riverfront.',refs:[1,2]}],
    sources:[{page_id:'P3',kind:'reporting'},{page_id:'P4',kind:'reporting'}]};
  const dir=root(t),calls=[];
  const ask=(_s,input,format,name)=>{
    calls.push(name);
    if(name==='ptd_write_from_sources')return {value:{decisions:{P1_P2:'drafted',P3_P4:'drafted'},stories:[directDraft,additional]}};
    return {value:{reviews:input.drafts.map(d=>({id:d.id,approved:true,reason:'verified',
      checked_source_ids:d.sources.map(s=>s.source_id),supporting_passages:d.sources.map(s=>s.passages[0].id)}))}};
  };
  const result=await publish(dir,now,ask,()=>report);
  assert.equal(result.added.length,2);
  assert.equal(calls.length,2);
  const file=JSON.parse(readFileSync(join(dir,'data/ptd-ai-news.json'),'utf8'));
  assert.equal(file.edition,'ptd_original_v1');
  assert.equal(file.items.length,2);assert(file.items.every(isOriginal));
  assert(file.items.every(item=>file.edition===item.edition));
  const urls=readFileSync(join(dir,'sitemap-ptd-news.xml'),'utf8');
  for (const item of file.items) {
    assert(urls.includes('https://ptdtoday.com'+item.share));
    assert(readFileSync(join(dir,item.share.slice(1)),'utf8').includes(item.title));
  }
});


test('a temporary error retries only the affected request and honors Retry-After',async t=>{
  const stages=[],waits=[];
  mockApi(t,body=>{
    stages.push(body.text.format.name);
    if(stages.length===1)return completed({decisions:{P1_P2:'drafted'},stories:[directDraft]},[]);
    if(stages.length===2)return Response.json({error:{code:'rate_limit_exceeded'}},
      {status:429,headers:{'Retry-After':'25'}});
    return completed({reviews:[passageApproval]},[]);
  });
  const directory=root(t);
  const result=await publish(directory,now,productionRequests(ms=>waits.push(ms)),currentReport);
  assert.deepEqual(waits,[25000]);
  assert.deepEqual(stages,['ptd_write_from_sources','ptd_review_from_sources','ptd_review_from_sources']);
  assert.equal(result.added.length,1);
  assert.equal(JSON.parse(readFileSync(join(directory,'data/ptd-ai-news.json'))).verified_runs_today,1);
});

test('one retry per run even if drafting and review both encounter a temporary error',async t=>{
  const dir=root(t),waits=[];
  let calls=0;
  mockApi(t,()=>{
    if(++calls===2)return completed({decisions:{P1_P2:'drafted'},stories:[directDraft]},[]);
    return new Response('PRIVATE_MARKER',{status:503});
  });
  await assert.rejects(publish(dir,now,productionRequests(ms=>waits.push(ms)),currentReport),
    e=>/Source review HTTP 503/.test(e.message)&&!e.message.includes('PRIVATE_MARKER'));
  assert.deepEqual(waits,[15000]);
  assert.equal(calls,3);
  assert(!existsSync(join(dir,'data/ptd-ai-news.json')));
});

test('an unspecified 429 logs only known categories, without an immediate retry',async t=>{
  let calls=0;
  mockApi(t,()=>Response.json({error:{code:null,type:++calls===1?'insufficient_quota':'PRIVATE_MARKER'}},{status:429}));
  const ask=productionRequests(()=>assert.fail('no retry without an explicit temporary code'));
  await assert.rejects(publish(root(t),now,ask,currentReport),/HTTP 429.*quota unavailable/);
  await assert.rejects(publish(root(t),now,ask,currentReport),e=>/HTTP 429.*No immediate retry/.test(e.message)&&!e.message.includes('PRIVATE_MARKER'));
  assert.equal(calls,2);
});

test('quota, authentication and long rate limits receive no immediate retry',async t=>{
  const failures=[[429,'insufficient_quota'],[401,'invalid_api_key'],[429,'rate_limit_exceeded']];
  let calls=0;
  mockApi(t,()=>{
    const [status,code]=failures[calls++];
    return Response.json({error:{code}},{status,headers:{'Retry-After':calls===3?'90':'1'}});
  });
  for(const [status] of failures)await assert.rejects(
    publish(root(t),now,productionRequests(()=>assert.fail('unexpected retry')),currentReport),
    new RegExp('Drafting HTTP '+status));
  assert.equal(calls,3);
});

test('recovery reads the alternate sections and keeps a completed editorial rejection final',async t=>{
  const report=currentReport(),dir=root(t),waits=[];
  for(const p of report.pages)p.section=sectionsFor(now,true).find(s=>new URL(s).host===new URL(p.url).host);
  report.sites=[];
  let calls=0;
  mockApi(t,()=>++calls===1?completed({decisions:{P1_P2:'drafted'},stories:[directDraft]},[]):
    completed({reviews:[{...passageApproval,approved:false,reason:'too_close_to_source'}]},[]));
  await assert.rejects(publish(dir,now,productionRequests(ms=>waits.push(ms)),request=>{
    assert.deepEqual(request.sections,sectionsFor(now,true));
    return report;
  },{},true),/wording too close/);
  assert.equal(calls,2);
  assert.deepEqual(waits,[]);
  assert(!existsSync(join(dir,'ai-news')));
});

// Scheduled recovery uses the same publication gate and the same clock as production.
function primaryFixture(t,{first='unsupported_claim',second='verified',repeat=false,mirror=false,clock=()=>now}={}){
  const dir=root(t),batches=[],calls=[],unused=[];
  const collect=req=>{
    const report=currentReport(),retry=batches.length>0;
    assert(batches.length<2);
    if(retry){
      assert.deepEqual(new Set(req.exclude_keys),new Set(batches[0].attempted_keys));
      assert(!req.sections.some(s=>new URL(s).host==='www.dawn.com'));
      assert.deepEqual(req.national,sectionPlan(now,true).national);
      for(const p of report.pages){
        p.section=req.sections.find(s=>new URL(s).host===new URL(p.url).host);
        if(!repeat)p.url=p.url.replace('library-saturday','bus-opening');
      }
      if(mirror)report.pages[0].lines=report.pages[0].lines.map(s=>s.toUpperCase()+'  ');
      else if(!repeat){
        Object.assign(report.pages[0],{heading:'Electric buses start service in Rouen',lines:[
          'Saturday marked the start of passenger service on a pair of electric bus lines through central Rouen, in France.',
          'The routes take passengers between the train station and the riverbank, according to a map posted at the stop.']});
        Object.assign(report.pages[1],{heading:'Rouen riders try two new bus lines',lines:[
          'In Rouen, two new routes opened to riders on Saturday with battery-powered vehicles running from the rail terminal to the waterfront.',
          'A reporter made the trip on one of the electric buses during its first morning of operation in the French city.']});
      }
      report.sites=[];
      report.attempted_keys=report.pages.map(p=>sourceKey(p.url));
      report.checked=report.pages.length;
    }else{
      assert.deepEqual(req.sections,sectionsFor(now));
      if(first==='unpaired')report.pairs=[];
    }
    batches.push(report);
    return report;
  };
  const ask=(_s,input,_schema,name)=>{
    const retry=batches.length===2;
    calls.push(name);
    if(name==='ptd_write_from_sources'){
      if(!retry&&first==='invalid')return {value:{decisions:{},stories:[]}};
      if(!retry&&first==='no_drafts')return {value:{decisions:{P1_P2:'different_event'},stories:[]}};
      if(retry&&second==='error')throw Error('PRIVATE');
      const story=retry&&second!=='duplicate'?{...directDraft,title:'Rouen opens two electric bus routes in the city centre',place:'Rouen, France',
        paragraphs:[{text:'On Saturday two electric bus routes opened in Rouen, connecting the railway station and the riverfront.',refs:[1,2]}]}:directDraft;
      return {value:{decisions:{P1_P2:'drafted'},stories:[story]}};
    }
    assert.equal(name,'ptd_review_from_sources');
    if(retry&&second==='duplicate')assert.fail('duplicate was sent for review');
    return {value:{reviews:input.drafts.map(d=>decide(d,retry?second:first))}};
  };
  return {dir,calls,batches,unused,run:(sender=ask)=>scheduledPrimary({root:dir,clock,ask:sender,collect,onUnused:()=>unused.push(true)})};
}

test('a mirror under fresh URLs cannot trigger another AI call, even after a formatting change',async t=>{
  const x=primaryFixture(t,{mirror:true});
  await assert.rejects(x.run(),/No usable pair/);
  assert.equal(x.batches.length,2);
  assert.equal(x.calls.length,2);
  assert(!existsSync(join(x.dir,'data/ptd-ai-news.json')));
});

test('only distinct, unsubmitted article bodies survive the first scan for a later match',async()=>{
  const history={attempted:new Set(),stopped:new Set()},report=currentReport();
  const copy=structuredClone(report.pages[0]);
  copy.url+='-copy';
  copy.lines=copy.lines.map(s=>s.toUpperCase());
  const unused={...copy,url:copy.url+'-unseen',lines:copy.lines.map(s=>'Different article about an exhibit. '+s)};
  report.pages.push(copy,unused,{...unused,url:unused.url+'-mirror'});
  report.attempted_keys=report.pages.map(p=>sourceKey(p.url));
  report.checked=report.pages.length;
  await preflight({used_keys:[]},now,()=>report,{},false,history);
  assert.deepEqual(history.unseen.map(p=>p.url),[unused.url]);
});

test('an unsupported claim triggers immediate research on fresh URLs and a separate review, publishing once',async t=>{
  const x=primaryFixture(t);
  const result=await x.run();
  assert.equal(result.added.length,1);
  assert.deepEqual(x.calls,['ptd_write_from_sources','ptd_review_from_sources','ptd_write_from_sources','ptd_review_from_sources']);
  assert.equal(x.batches.length,2);
  assert.deepEqual(x.unused,[]);
  const feed=JSON.parse(readFileSync(join(x.dir,'data/ptd-ai-news.json')));
  assert.equal(feed.verified_runs_today,1);
  assert.match(feed.items[0].title,/Rouen/);
  assert.deepEqual(feed.used_keys,x.batches[1].pages.map(p=>sourceKey(p.url)));
  assert(!JSON.stringify(feed).includes('Lyon'));
});

test('no valid pair or no drafted event starts fresh discovery, while malformed decisions never do',async t=>{
  for(const [first,n] of [['unpaired',2],['no_drafts',3]]){
    const x=primaryFixture(t,{first});
    assert.equal((await x.run()).added.length,1);
    assert.equal(x.calls.length,n);
    assert.equal(x.batches.length,2);
  }
  const x=primaryFixture(t,{first:'invalid'});
  await assert.rejects(x.run(),/invalid per-pair/);
  assert.equal(x.batches.length,1);
  assert.deepEqual(x.unused,[true]);
});

test('a small first batch and a fresh second batch publish as one edition',async t=>{
  const x=primaryFixture(t,{first:'verified'});
  const result=await x.run();
  assert.equal(x.calls.length,4);
  assert.equal(x.batches.length,2);
  assert.equal(result.added.length,2);
  const feed=JSON.parse(readFileSync(join(x.dir,'data/ptd-ai-news.json')));
  assert.equal(feed.verified_runs_today,1);
  assert.deepEqual(feed.items.map(a=>a.place),['Rouen, France','Lyon, France']);
  assert.equal(new Set(feed.used_keys).size,4);
  assert(feed.items.every(a=>existsSync(join(x.dir,a.share))));
  assert.equal((readFileSync(join(x.dir,'sitemap-ptd-news.xml'),'utf8').match(/<loc>/g)||[]).length,2);
});

test('failed, rejected, or repetitive supplemental reporting preserves approved articles',async t=>{
  for(const choice of [{second:'unsupported_claim'},{repeat:true},{second:'error'},{second:'duplicate'}]){
    const x=primaryFixture(t,{first:'verified',...choice});
    const result=await x.run();
    assert.equal(x.batches.length,2);
    assert.equal(x.calls.length,choice.repeat?2:choice.second==='unsupported_claim'?4:3);
    assert.equal(result.added.length,1);
    assert.equal(result.added[0].title,directDraft.title);
    assert.deepEqual(x.unused,[]);
    const feed=JSON.parse(readFileSync(join(x.dir,'data/ptd-ai-news.json')));
    assert.equal(feed.items.length,1);
    assert.equal(feed.verified_runs_today,1);
    assert.equal(feed.used_keys.length,2);
    assert(!JSON.stringify(feed).includes('PRIVATE'));
  }
});

test('an expiring job publishes the first approvals and a full day never starts discovery',async t=>{
  let n=0;
  const x=primaryFixture(t,{first:'verified',clock:()=>now+(n++)*9*60000});
  assert.equal((await x.run()).added.length,1);
  assert.equal(x.batches.length,1);
  const file=join(x.dir,'data/ptd-ai-news.json');
  const prior=JSON.parse(readFileSync(file));
  const snapshots=Array.from({length:23},(_,i)=>{
    const id=i.toString(16).padStart(24,'0');
    return {...prior.items[0],id,share:'/ai-news/'+id+'.html'};
  });
  const full=JSON.stringify({...prior,items:[...prior.items,...snapshots]});
  writeFileSync(file,full);
  const out=await scheduledPrimary({root:x.dir,clock:()=>now,ask:()=>assert.fail('unexpected model request'),
    collect:()=>assert.fail('unexpected discovery')});
  assert(out.skipped);
  assert.equal(readFileSync(file,'utf8'),full);
});

test('two or three approvals still permit a supplement while the day is short',async t=>{
  for(const count of [2,3]){
    const dir=root(t),calls=[];
    const titles=['Lyon opens a municipal library','Nice unveils new coastal park','Paris opens city museum',
      'Arras restores train station','Rennes builds tram line','Marseille hosts science fair',
      'Lille completes bridge over canal','Amiens launches language courses','Nantes theatre reopens after fire',
      'Toulouse adds two electric buses','Avignon begins airport renovation'];
    let batches=0;
    const collect=req=>{
      batches++;
      const n=batches===1?count:8,report=sampleReport(n*2);
      report.pages.forEach((p,i)=>{
        p.section=req.sections[i];
        p.url=new URL('/article/batch-'+batches+'-source-'+i,p.section).href;
        p.lines[0]+=' Local report '+batches+' number '+i+'.';
      });
      report.pairs=Array.from({length:n},(_,j)=>[2*j,2*j+1]);
      report.checked=report.pages.length;
      report.attempted_keys=report.pages.map(p=>sourceKey(p.url));
      if(batches===1)report.sites=req.sections.slice(-5).map(section=>({section,stopped:true,counts:{index_access_denied:1}}));
      if(batches===2){
        assert.equal(req.sections.length,64);
        assert(!req.sections.includes('https://www.fifa.com/en/news'));
        assert(!req.sections.includes('https://globalnews.ca/money/'));
        assert(req.sections.includes('https://www.bls.gov/bls/newsrels.htm'));
        assert(req.sections.includes('https://www.sec.gov/news/pressreleases.rss'));
        assert(req.sections.includes('https://techcrunch.com/category/artificial-intelligence/'));
        assert.equal(new Set(req.sections.map(s=>new URL(s).host)).size,req.sections.length);
        assert(!existsSync(join(dir,'data/ptd-ai-news.json')));
      }
      return report;
    };
    const ask=(_s,input,_schema,name)=>{
      calls.push(name);
      if(batches===2){
        assert.equal(input.recent_published.length,count);
        assert(input.recent_published.every(p=>titles.includes(p.title)&&!p.sources));
      }
      if(input.drafts)return {value:{reviews:input.drafts.map(d=>decide(d,'verified'))}};
      const pairs=Object.entries(input.candidate_pairs);
      return {value:{decisions:Object.fromEntries(pairs.map(([key])=>[key,'drafted'])),
        stories:pairs.map(([,pair],i)=>({...directDraft,title:titles[(batches-1)*count+i],paragraphs:fixtureBody(titles[(batches-1)*count+i]),
          sources:pair.map(page_id=>({page_id,kind:'reporting'}))}))}};
    };
    const result=await scheduledPrimary({root:dir,clock:()=>now,ask,collect});
    assert.equal(batches,2);
    assert.equal(calls.length,2*batches);
    assert.equal(result.added.length,count+8);
    assert.equal(JSON.parse(readFileSync(join(dir,'data/ptd-ai-news.json'))).verified_runs_today,1);
  }
});

test('no third round after two holds, earlier feed and sitemap stay byte-identical',async t=>{
  const x=primaryFixture(t,{first:'not_independent',second:'unsupported_claim'});
  const prior='{"version":1,"public_only":true,"items":[]}\n';
  mkdirSync(join(x.dir,'data'));
  writeFileSync(join(x.dir,'data/ptd-ai-news.json'),prior);
  writeFileSync(join(x.dir,'sitemap-ptd-news.xml'),'original');
  await assert.rejects(x.run(),/claim not supported/);
  assert.deepEqual(x.unused,[]);
  assert.equal(x.calls.length,4);
  assert.equal(readFileSync(join(x.dir,'data/ptd-ai-news.json'),'utf8'),prior);
  assert.equal(readFileSync(join(x.dir,'sitemap-ptd-news.xml'),'utf8'),'original');
  assert(!existsSync(join(x.dir,'ai-news')));
});

test('no resubmission of previously considered URLs and no immediate retry outside the window',async t=>{
  const x=primaryFixture(t,{repeat:true});
  await assert.rejects(x.run(),/No usable pair/);
  assert.equal(x.calls.length,2);
  assert.deepEqual(x.unused,[true]);
  let tick=now;
  const y=primaryFixture(t,{clock:()=>{const time=tick;tick+=8*3600000;return time;}});
  await assert.rejects(y.run(),/claim not supported/);
  assert.equal(y.batches.length,1);
  assert.deepEqual(y.unused,[true]);
});

test('a transient HTTP retry cannot leave an unfunded second review or exceed four requests',async t=>{
  const x=primaryFixture(t);
  let calls=0;
  mockApi(t,()=>{
    if(++calls===1)return new Response('',{status:503});
    if(calls===2)return completed({decisions:{P1_P2:'drafted'},stories:[directDraft]},[]);
    return completed({reviews:[{...passageApproval,approved:false,reason:'not_independent'}]},[]);
  });
  const ask=productionRequests(()=>{});
  await assert.rejects(x.run(ask),/sources not independent/);
  assert.equal(calls,3);
  assert.equal(x.batches.length,1);
  assert.deepEqual(x.unused,[true]);
  assert.equal(ask.remaining(),1);
});

test('recovery permits no fifth request after an unavailable independent reviewer',async t=>{
  const x=primaryFixture(t);
  let calls=0;
  mockApi(t,()=>{
    calls++;
    if(calls===1)return completed({decisions:{P1_P2:'drafted'},stories:[directDraft]},[]);
    if(calls===2)return completed({reviews:[{...passageApproval,approved:false,reason:'unsupported_claim'}]},[]);
    if(calls===3)return completed({decisions:{P1_P2:'drafted'},stories:[
      {...directDraft,title:'Rouen opens two electric bus routes in the city centre',place:'Rouen, France'}]},[]);
    return new Response('',{status:503});
  });
  await assert.rejects(x.run(productionRequests(()=>assert.fail('no more retries'))),/Source review HTTP 503/);
  assert.equal(calls,4);
  assert.deepEqual(x.unused,[]);
  assert(!existsSync(join(x.dir,'data/ptd-ai-news.json')));
});

test('retain all ten approved stories out of twelve instead of cutting off at eight',async t=>{
  const report=sampleReport(24),dir=root(t),stats={};
  const events=['Lyon opens a public library','Rennes completes repairs on an old theatre',
    'Rouen introduces a tram service','Marseille unveils transport plan',
    'Paris expands cycle lane network','Amiens holds annual music festival',
    'Lille launches language course','Chartres unveils restored church windows',
    'Caen expands its science museum','Nice inaugurates a promenade',
    'Nantes airport returns to service','Toulouse restores freight railway operations'];
  report.pairs=events.map((_,i)=>[i*2,i*2+1]);
  const ask=(_system,input,_format,name)=>{
    if(name==='ptd_write_from_sources'){
      assert.equal(input.max_stories,12);
      const pairs=Object.entries(input.candidate_pairs);
      assert.equal(pairs.length,12);
      return {value:{decisions:Object.fromEntries(pairs.map(([key])=>[key,'drafted'])),
        stories:pairs.map(([,pair],i)=>({...directDraft,title:events[i],paragraphs:fixtureBody(events[i]),
          sources:pair.map(page_id=>({page_id,kind:'reporting'}))}))}};
    }
    assert.equal(input.drafts.length,12);
    return {value:{reviews:input.drafts.map(d=>({id:d.id,approved:d.id>2,
      reason:d.id===1?'not_independent':d.id===2?'too_close_to_source':'verified',
      checked_source_ids:d.sources.map(s=>s.source_id),supporting_passages:d.sources.map(s=>s.passages[0].id)}))}};
  };
  const result=await publish(dir,now,ask,()=>report,stats);
  assert.equal(stats.approved,10);
  assert.deepEqual(result.added.map(x=>x.title),events.slice(2));
  const feed=JSON.parse(readFileSync(join(dir,'data/ptd-ai-news.json'),'utf8'));
  assert.equal(feed.items.length,10);
  assert.equal(feed.used_keys.length,20);
  assert.equal(feed.verified_runs_today,1);
  assert.equal((readFileSync(join(dir,'sitemap-ptd-news.xml'),'utf8').match(/<loc>/g)||[]).length,10);
});

import {targetedResearch,leadFirst} from './ptd_verified_news.mjs';

test('event-first research uses a separate direct evidence review and never publishes source links',async t=>{
  const dir=root(t),calls=[];
  const ask=async (system,input,format,name)=>{
    calls.push(name);
    if(name==='ptd_research'){
      assert.match(system,/individual events by the specific actor/);
      assert.equal(input.max_stories,8);
      return {value:{stories:[draft]},seen};
    }
    assert.equal(name,'ptd_review_from_sources');
    assert.equal(input.drafts.length,1);
    assert(input.drafts[0].sources.every(s=>s.passages.length>=2));
    return {value:{reviews:[decide(input.drafts[0],'verified')]},seen:new Map()};
  };
  const result=await targetedResearch(dir,now,ask,receipts);
  assert.deepEqual(calls,['ptd_research','ptd_review_from_sources']);
  assert.equal(result.added.length,1);
  const raw=readFileSync(join(dir,'data/ptd-ai-news.json'),'utf8');
  assert(!raw.includes(a)&&!raw.includes(b)&&!raw.includes('PRIVATE_MARKER'));
  assert.equal(JSON.parse(raw).items[0].evidence,EVIDENCE);
});

test('targeted research cannot bypass a refused page or two copies of one wire',async t=>{
  for(const get of [
    xs=>[checked(xs[0],0),{url:xs[1].url,status:'access_denied'}],
    xs=>receipts(xs).map(p=>({...p,wires:['Reuters']}))
  ]){
    const dir=root(t);let calls=0;
    const ask=async()=>{calls++;return {value:{stories:[draft]},seen};};
    await assert.rejects(targetedResearch(dir,now,ask,get),/Review request skipped/);
    assert.equal(calls,1);
    assert(!existsSync(join(dir,'data/ptd-ai-news.json')));
  }
});

test('event-first primary can recover using fresh direct publisher evidence without repeating search',async t=>{
  const dir=root(t),calls=[];
  const primary=(r,n,ask,_collect,stats,backup,history)=>
    targetedResearch(r,n,ask,()=>assert.fail('no source checks for empty search'),stats,backup,history);
  const ask=async(_s,input,_f,name)=>{
    calls.push(name);
    if(name==='ptd_research')return {value:{stories:[]},seen};
    if(name==='ptd_write_from_sources')return {value:{decisions:{P1_P2:'drafted'},stories:[directDraft]}};
    return {value:{reviews:[decide(input.drafts[0],'verified')]},seen:new Map()};
  };
  const collect=req=>{
    const report=currentReport();
    for(const p of report.pages)p.section=req.sections.find(s=>new URL(s).host===new URL(p.url).host);
    report.sites=[];
    return report;
  };
  const result=await scheduledPrimary({root:dir,clock:()=>now,ask,collect,primary});
  assert.equal(result.added.length,1);
  assert.deepEqual(calls,['ptd_research','ptd_write_from_sources','ptd_review_from_sources']);
});

test('a failed supplement keeps a targeted primary approval and its original timestamp',async t=>{
  const dir=root(t),calls=[];
  const primary=(r,n,ask,_collect,stats,backup,history)=>
    targetedResearch(r,n,ask,receipts,stats,backup,history);
  const ask=async(_s,input,_f,name)=>{
    calls.push(name);
    if(name==='ptd_research')return {value:{stories:[draft]},seen};
    assert.equal(name,'ptd_review_from_sources');
    return {value:{reviews:[decide(input.drafts[0],'verified')]},seen:new Map()};
  };
  const result=await scheduledPrimary({root:dir,clock:()=>now,ask,primary,collect:()=>{
    throw Error('unavailable alternate source discovery');
  }});
  assert.equal(result.added.length,1);
  assert.equal(result.added[0].published_at,new Date(now).toISOString());
  assert.deepEqual(calls,['ptd_research','ptd_review_from_sources']);
});

test('lead-first rejects inaccessible evidence before paying for drafting',async t=>{
  const dir=root(t),calls=[];
  const ask=async(_system,_input,_schema,name)=>{
    calls.push(name);
    return {value:{pairs:[{sources:draft.sources}]},seen};
  };
  await assert.rejects(leadFirst(dir,now,ask,xs=>xs.map(x=>({url:x.url,status:'robots_denied'}))),/No readable independent candidate pair/);
  assert.deepEqual(calls,['ptd_research']);
  assert(!existsSync(join(dir,'data/ptd-ai-news.json')));
});
test('lead-first writes only from directly checked pages and then independently reviews',async t=>{
  const dir=root(t),calls=[];
  const ask=async(_system,input,_schema,name)=>{
    calls.push(name);
    if(name==='ptd_research')return {value:{pairs:[{sources:draft.sources}]},seen};
    if(name==='ptd_write_from_sources'){
      assert.equal(input.pages.length,2);
      assert(input.pages.every(p=>p.passages.length>=2));
      return {value:{decisions:{P1_P2:'drafted'},stories:[directDraft]}};
    }
    assert.equal(name,'ptd_review_from_sources');
    return {value:{reviews:[decide(input.drafts[0],'verified')]},seen:new Map()};
  };
  const result=await leadFirst(dir,now,ask,xs=>receipts(xs).map(p=>({...p,wires:[]})));
  assert.equal(result.added.length,1);
  assert.deepEqual(calls,['ptd_research','ptd_write_from_sources','ptd_review_from_sources']);
});
test('lead-first primary retries fresh sources if all drafts fail validation and two calls remain',async t=>{
  const dir=root(t),calls=[];
  const primary=(r,n,ask,_collect,stats,backup,history)=>
    leadFirst(r,n,ask,xs=>receipts(xs).map(p=>({...p,wires:[]})),stats,backup,history);
  const ask=async(_s,input,_f,name)=>{
    calls.push(name);
    assert(calls.length<=4);
    if(name==='ptd_research')return {value:{pairs:[{sources:draft.sources}]},seen};
    if(name==='ptd_write_from_sources'){
      const story=calls.length===2?{...directDraft,title:''}:directDraft;
      return {value:{decisions:{P1_P2:'drafted'},stories:[story]}};
    }
    assert.equal(name,'ptd_review_from_sources');
    return {value:{reviews:[decide(input.drafts[0],'verified')]},seen:new Map()};
  };
  ask.remaining=()=>4-calls.length;
  const collect=req=>{
    const report=currentReport();
    for(const p of report.pages)p.section=req.sections.find(s=>new URL(s).host===new URL(p.url).host);
    report.sites=[];
    return report;
  };
  const result=await scheduledPrimary({root:dir,clock:()=>now,ask,collect,primary});
  assert.equal(result.added.length,1);
  assert.deepEqual(calls,['ptd_research','ptd_write_from_sources','ptd_write_from_sources','ptd_review_from_sources']);
});
import './ptd_world.test.mjs';

test('every production mode checks readable pairs before spending anything',async t=>{
  for(const options of [{},{preview:true},{scheduled:true}]){
    const dir=root(t),attempts=[],unused=[];
    const collect=req=>{
      attempts.push(req.sections);
      return {sites:[],checked:0,attempted_keys:[],pages:[],pairs:[]};
    };
    let calls=0;
    await assert.rejects(runEdition({...options,root:dir,clock:()=>now,collect,
      ask:()=>{calls++;throw Error('unexpected request');},onUnused:()=>unused.push(true)}),/No usable pair/);
    assert.equal(calls,0);
    assert.equal(attempts.length,options.preview?2:6);
    assert.deepEqual(attempts[0],sectionsFor(now,!!options.backup));
    assert.equal(unused.length,0);
    assert(!existsSync(join(dir,'data')));
  }
});

test('the source-only diagnostic checks alternate desks, excludes previously read URLs and writes nothing',async t=>{
  const dir=root(t),scans=[];
  mockApi(t,()=>assert.fail('never spend on diagnostics'));
  const stats=await checkSources({root:dir,now,collect:req=>{
    scans.push(req);
    if(scans.length===1)return {...currentReport(),pairs:[]};
    assert.deepEqual(new Set(req.exclude_keys),new Set(currentReport().attempted_keys));
    assert(!req.sections.some(s=>new URL(s).host==='www.dawn.com'));
    return {sites:[],checked:0,attempted_keys:[],pages:[],pairs:[]};
  }});
  assert.deepEqual(stats.map(s=>s.pairs),[0,0]);
  assert(!existsSync(join(dir,'data')));
  assert(!existsSync(join(dir,'ai-news')));
});

test('a structurally invalid first batch can be held while a new batch is reviewed',async t=>{
  const dir=root(t),steps=[];
  const collect=req=>req.exclude_keys.length?emptyScan():evidenceSet(req,16);
  mockApi(t,body=>{
    assert.equal(body.tools,undefined);
    const name=body.text.format.name;
    steps.push(name);
    const input=JSON.parse(body.input[1].content);
    if(name==='ptd_write_from_sources'){
      const entries=Object.entries(input.candidate_pairs);
      const story=longForm(0,entries[0][1]);
      if(steps.length===1)story.title='Bad';
      const decisions=Object.fromEntries(entries.map(([k],i)=>[k,i===0?'drafted':'different_event']));
      return completed({decisions,stories:[story]},[]);
    }
    assert.equal(name,'ptd_review_from_sources');
    return completed({reviews:input.drafts.map(approveSections)},[]);
  });
  const result=await runEdition({root:dir,clock:()=>now,collect});
  assert.deepEqual(steps,['ptd_write_from_sources','ptd_write_from_sources','ptd_review_from_sources']);
  assert.equal(result.added.length,1);
  const feed=JSON.parse(readFileSync(join(dir,'data/ptd-ai-news.json')));
  assert.equal(feed.verified_runs_today,1);
  assert.equal(feed.items[0].title,longForm().title);
  assert(readFileSync(join(dir,feed.items[0].share),'utf8').includes(longForm().title));
  assert(readFileSync(join(dir,'sitemap-ptd-news.xml'),'utf8').includes(feed.items[0].share));
});

test('if a window ends during discovery no model request or write can begin',async t=>{
  const dir=root(t);
  let at=now,calls=0;
  await assert.rejects(runEdition({root:dir,clock:()=>at,collect:()=>{
    at+=8*3600000;
    return currentReport();
  },ask:()=>{calls++;}}),/window expired/);
  assert.equal(calls,0);
  assert(!existsSync(join(dir,'ai-news')));
});

test('every approved feed rotates through the reader and one issuer cannot qualify alone',async t=>{
  const seenFeeds=new Set();
  for(let i=0;i<12;i++){
    const at=Date.UTC(2026,11,20,8*i);
    for(const retry of [false,true]){
      const feeds=sectionsFor(at,retry).filter(u=>/\/feeds\/|\/rss\/|\.rss$/.test(u));
      assert.equal(feeds.length,5);
      for(const url of feeds)seenFeeds.add(url);
    }
  }
  assert.equal(seenFeeds.size,9);
  const data=currentReport(),p=data.pages[0];
  p.section='https://www.federalreserve.gov/feeds/press_all.xml';
  p.url='https://www.federalreserve.gov/newsevents/pressreleases/other20261219a.htm';
  data.pages=[p];data.pairs=[];data.checked=1;data.attempted_keys=[sourceKey(p.url)];
  const stats=await checkSources({root:root(t),now,collect:req=>{
    if(req.exclude_keys.length)return {sites:[],checked:0,attempted_keys:[],pages:[],pairs:[]};
    assert(req.domains.includes('federalreserve.gov'));
    return data;
  }});
  assert.equal(stats[0].issuers,1);
  assert.equal(stats[0].pairs,0);
});

test('the second scan can complete an unseen first-scan article without refetching or skipping review',async t=>{
  const dir=root(t),calls=[];
  let turn=0;
  const collect=req=>{
    if(turn>=2)return emptyScan();
    const p=currentReport().pages[turn++];
    p.section=req.sections.find(s=>new URL(s).host===new URL(p.url).host);
    assert(req.sections.includes(p.section));
    if(turn===2){
      assert(req.exclude_keys.includes(sourceKey(currentReport().pages[0].url)));
      assert.deepEqual(req.previous[0].lines,[currentReport().pages[0].lines[0]]);
      assert(!req.previous[0].url);
    }
    return {pages:[p],checked:1,attempted_keys:[sourceKey(p.url)],sites:[],pairs:[]};
  };
  const ask=(_s,input,_schema,name)=>{
    calls.push(name);
    if(name==='ptd_write_from_sources'){
      assert.deepEqual(input.pages.map(p=>p.heading),currentReport().pages.map(p=>p.heading));
      return {value:{decisions:{P1_P2:'drafted'},stories:[longForm()]}};
    }
    assert.equal(name,'ptd_review_from_sources');
    assert(input.drafts[0].sources.every(x=>x.passages.length===2));
    return {value:{reviews:input.drafts.map(approveSections)}};
  };
  const result=await runEdition({root:dir,clock:()=>now,collect,ask});
  assert.equal(turn,2);
  assert.deepEqual(calls,['ptd_write_from_sources','ptd_review_from_sources']);
  assert.equal(result.added.length,1);
  assert.equal(result.added[0].title,longForm().title);
});

test('completing a pair between scans still respects refusals, shared copy, source reuse and multiple independent publishers',async t=>{
  for(const reason of ['same-wire','refused','submitted','repeated','unrelated']){
    const dir=root(t);
    let turn=0;
    const collect=req=>{
      const docs=currentReport().pages;
      for(const doc of docs)doc.section=req.sections.find(s=>new URL(s).host===new URL(doc.url).host);
      const first=turn++===0;
      const p=docs[first?0:1];
      const pages=[p],sites=[],pairs=[];
      if(reason==='same-wire')p.wires=['AP'];
      if(first&&reason==='refused')sites.push({section:p.section,counts:{access_denied:1},stopped:true});
      if(first&&reason==='submitted'){pages.push(docs[1]);pairs.push([0,1]);}
      if(!first&&reason==='submitted')p.url+='-fresh';
      if(!first&&reason==='repeated')pages[0]=docs[0];
      if(!first&&reason==='unrelated')p.lines=p.lines.map(line=>line.replace(/reading|library|books?|loans|Lyon|readers|opening/gi,'roads'));
      return {pages,checked:pages.length,attempted_keys:pages.map(q=>sourceKey(q.url)),sites,pairs};
    };
    const result=await checkSources({root:dir,now,collect});
    assert.equal(result[1].pairs,0,reason);
    assert.equal(result[1].cross_scan,0,reason);
    assert.equal(turn,2);
    assert(!existsSync(join(dir,'data')));
  }
});

import {progress,editionDay,deskInfo,TARGET} from './ptd_coverage.mjs';
import {addedStories,verifyDelivery} from './ptd_delivery.mjs';

test('every subject has rotating specialist peers with fixed, unique, allowlisted hosts',async()=>{
  const desksSeen=new Set();
  for(let i=0;i<12;i++){
    const tick=now+i*14400000;
    await assert.rejects(preflight({items:[]},tick,req=>{
      const indexes=[...req.sections,...req.desks];
      assert.equal(req.desks.length,64);
      assert.equal(new Set(indexes.map(s=>new URL(s).hostname)).size,indexes.length);
      for(const url of req.desks){
        const u=new URL(url),hint=deskInfo.get(url);
        assert.equal(u.protocol,'https:');assert(!u.search&&!u.hash&&!u.port&&!u.username);
        assert(hint&&globalThis.PTDCatalog.subjects.includes(hint.topic));
        assert(!hint.region||globalThis.PTDCatalog.regions.includes(hint.region));
        assert(req.desk_domains.some(d=>u.hostname===d||u.hostname==='www.'+d));
        desksSeen.add(url);
      }
      const beats=req.desks.map(url=>deskInfo.get(url).topic);
      for(const topic of globalThis.PTDCatalog.subjects)assert(beats.filter(x=>x===topic).length>=2,topic);
      return {checked:0,pages:[],pairs:[],sites:[]};
    },{},!!(i%2)),/No usable pair/);
  }
  assert(desksSeen.size>80);
});

test('only distinct verified AI news counts, on the local publication day including DST',async t=>{
  const dir=root(t);
  await generate(dir,now,good);
  const x=JSON.parse(readFileSync(join(dir,'data/ptd-ai-news.json'))).items[0];
  assert.equal(progress([x],now).count,0);
  x.paragraphs=longForm().paragraphs.map(({text})=>({text}));
  x.summary=x.paragraphs[0].text;
  x.why_it_matters=longForm().why_it_matters;
  const at=Date.parse('2026-12-20T04:59:59Z');
  const status=progress([x,x,{...x,type:'world_brief'},{...x,type:'video'},
    {...x,evidence:'held'},{...x,published_at:'2026-12-20T05:00:00Z'}],at);
  assert.equal(status.day,'2026-12-19');assert.equal(status.count,1);assert.equal(status.remaining,9);
  assert(!status.missing_topics.includes('Education'));assert(status.missing_topics.includes('Energy & power'));
  assert(!status.missing_regions.includes('Europe'));assert(status.missing_regions.includes('Africa'));
  assert.equal(progress([x],at+1000).remaining,10);
  for(const date of ['2026-03-08T05:00:00Z','2026-03-09T04:00:00Z','2026-11-01T04:00:00Z','2026-11-02T05:00:00Z']){
    assert.equal(editionDay(date),date.slice(0,10));
    assert.notEqual(editionDay(Date.parse(date)-1),editionDay(date));
  }
});

function longForm(i=0,pair=['P1','P2']){
  const titles=['Lyon opens a municipal library','Rennes completes repairs on an old theatre',
    'Rouen introduces a tram service','Marseille unveils transport plan',
    'Paris expands cycle lane network','Amiens holds annual music festival',
    'Lille launches language course','Chartres unveils restored church windows',
    'Caen expands its science museum','Nice inaugurates a promenade',
    'Nantes airport returns to service','Toulouse restores freight railway operations'];
  // Synthetic editorial sections exercise the exact length/format boundary.
  const paragraphs=['Lead','Outcome','Background','Next'].map((section,n)=>({
    text:section+' '+Array.from({length:44},(_,j)=>'word'+i+'x'+n+'y'+j).join(' ')+'.',refs:[1,2]}));
  return {...directDraft,title:titles[i],paragraphs,sources:pair.map(page_id=>({page_id,kind:'reporting'})),
    why_it_matters:'The outcome determines which local services residents can use during the municipal construction project.',why_refs:[1,2]};
}
function approveSections(d){
  const result=decide(d,'verified');
  return {...result,evidence_by_section:Array.from({length:5},()=>[...result.supporting_passages])};
}
const emptyScan=()=>({sites:[],checked:0,pages:[],attempted_keys:[],pairs:[]});
function evidenceSet(req,count){
  const report=sampleReport(2*count);
  for(const [i,p] of report.pages.entries()){
    p.section=req.sections[i];p.url=new URL('/story/example-'+i,p.section).href;
    p.lines.push(...Array.from({length:5},(_,n)=>('Research '+i+' section '+n+' Saturday ').padEnd(410,String.fromCharCode(65+i%26))));
  }
  report.checked=report.pages.length;
  report.attempted_keys=report.pages.map(p=>sourceKey(p.url));
  report.pairs=Array.from({length:count},(_,j)=>[2*j,2*j+1]);
  return report;
}

test('one scheduled edition pools global desks, reviews separate packets and publishes ten complete articles once',async t=>{
  const dir=root(t),file=join(dir,'data/ptd-ai-news.json');
  const scans=[],stages=[],seenPages=new Set();
  const collect=req=>{
    scans.push(req);
    assert.equal(Date.parse(req.now),now);
    if(scans.length>1){
      assert.equal(req.exclude_keys.length,32);
      return emptyScan();
    }
    return evidenceSet(req,16);
  };
  let approved=0;
  const ask=(_s,input,schema,name)=>{
    stages.push(name);
    assert(!existsSync(file));
    if(input.drafts){
      assert(schema.properties.reviews.items.properties.evidence_by_section);
      approved+=input.drafts.length;
      return {value:{reviews:input.drafts.map(approveSections)}};
    }
    assert(!schema.properties.stories.items.properties.alternative);
    assert.equal(input.recent_published.length,approved);
    assert.equal(input.missing_topics.includes('Education'),!approved);
    assert(input.coverage.some(x=>x.includes('Europe'))&&input.coverage.some(x=>x.includes('Asia')));
    for(const p of input.pages){
      const body=p.passages.map(x=>x.text).join('');
      assert(body.length>1350);
      assert(!seenPages.has(body));seenPages.add(body);
    }
    const entries=Object.entries(input.candidate_pairs);
    const n=Math.min(input.max_stories,entries.length,10-approved);
    return {value:{decisions:Object.fromEntries(entries.map(([k],i)=>[k,i<n?'drafted':'different_event'])),
      stories:entries.slice(0,n).map(([,pair],i)=>longForm(approved+i,pair))}};
  };
  const published=await runEdition({root:dir,clock:()=>now,scheduled:true,collect,ask});
  assert.equal(scans.length,6);
  assert.equal(new Set(scans.flatMap(r=>Object.values(r.national))).size,27);
  assert.deepEqual(stages,['ptd_write_from_sources','ptd_review_from_sources','ptd_write_from_sources','ptd_review_from_sources']);
  const feed=JSON.parse(readFileSync(file));
  assert.equal(published.added.length,TARGET);
  assert.equal(feed.items.length,10);
  assert.equal(new Set(feed.items.map(x=>x.title)).size,10);
  assert.equal(new Set(feed.used_keys).size,20);
  assert.equal(feed.verified_runs_today,1);
  const read=path=>readFileSync(join(dir,path),'utf8');
  for(const item of feed.items){
    assert.equal(item.paragraphs.length,4);
    const html=read(item.share);
    for(const paragraph of item.paragraphs)assert(html.includes(paragraph.text));
    assert(html.includes('<h2>Why it matters</h2><p>'+item.why_it_matters+'</p>'));
    assert(html.includes('AI-written article.'));
    assert(!html.includes('evidence_by_section'));
  }
  const result=await verifyDelivery(feed.items,{read,now});
  assert.equal(result.today,10);assert.equal(result.verified,10);assert.equal(result.remaining,0);
  assert.equal((read('sitemap-ptd-news.xml').match(/<loc>/g)||[]).length,10);
  assert((await runEdition({root:dir,clock:()=>now,scheduled:true,collect:()=>assert.fail('duplicate discovery')})).skipped);
});

test('production rejects short alternatives, padded articles and incomplete paragraph or analysis evidence',async t=>{
  for(const kind of ['brief','summary','short','padding','single source','why','missing evidence','foreign ID','alternative']){
    const dir=root(t);let calls=0;
    const ask=(_s,input)=>{
      calls++;
      if(input.drafts){
        const review=approveSections(input.drafts[0]);
        if(kind==='missing evidence')review.evidence_by_section.pop();
        if(kind==='foreign ID')review.evidence_by_section[2]=['D1S1.1','D99S2.1'];
        if(kind==='alternative'){
          assert(!input.drafts[0].alternative);
          Object.assign(review,{approved:false,reason:'unsupported_optional_detail',alternative:approveSections(input.drafts[0])});
        }
        return {value:{reviews:[review]}};
      }
      const story=kind==='brief'?structuredClone(directDraft):longForm();
      if(kind==='summary')story.paragraphs=story.paragraphs.slice(0,1);
      if(kind==='short')story.paragraphs[0].text=story.paragraphs[0].text.replace(/^Lead /,'');
      if(kind==='padding')story.paragraphs[3]=story.paragraphs[1];
      if(kind==='single source')story.paragraphs[2].refs=[1];
      if(kind==='why')story.why_refs=[1];
      story.alternative={title:draft.title,lead:draft.paragraphs[0].text,refs:[1,2]};
      return {value:{decisions:{P1_P2:'drafted'},stories:[story]}};
    };
    await assert.rejects(runEdition({root:dir,clock:()=>now,scheduled:true,
      collect:req=>req.exclude_keys.length?emptyScan():currentReport(),ask}),/No (source-grounded|independently reviewed)/);
    assert.equal(calls,['missing evidence','foreign ID','alternative'].includes(kind)?2:1);
    assert(!existsSync(join(dir,'data')));
  }
});

test('one scheduled job has a hard request ceiling, even when every pair is held',async t=>{
  const dir=root(t);let calls=0;
  const ask=(_s,input)=>{
    calls++;
    assert(!input.drafts);
    return {value:{decisions:Object.fromEntries(Object.keys(input.candidate_pairs).map(k=>[k,'different_event'])),stories:[]}};
  };
  await assert.rejects(runEdition({root:dir,clock:()=>now,scheduled:true,ask,
    collect:req=>req.exclude_keys.length?emptyScan():evidenceSet(req,24)}),/No source-grounded/);
  assert(calls>1&&calls<=11);
  assert(!existsSync(join(dir,'data')));
  const budget=productionRequests(()=>{},()=>{},12);
  assert.equal(budget.remaining(),12);
  assert.throws(()=>productionRequests(()=>{},()=>{},13),/Invalid editorial/);
});

test('scheduled packets are paced, retain their independent review and stop at twelve actual requests',async t=>{
  let tick=now,calls=0,guards=0;
  const waits=[];
  mockApi(t,()=>{
    calls++;
    tick+=2000;
    return completed({},[]);
  });
  const send=productionRequests(ms=>{waits.push(ms);tick+=ms;},()=>guards++,12,()=>tick);
  for(let i=0;i<6;i++){
    await send('fixture',{pages:[]},{},'ptd_write_from_sources');
    await send('fixture',{drafts:[]},{},'ptd_review_from_sources');
  }
  await assert.rejects(send('fixture',{pages:[]},{},'ptd_write_from_sources'),/limit reached/);
  assert.equal(send.remaining(),0);
  assert.equal(calls,12);
  assert.equal(guards,12);
  assert.deepEqual(waits,Array(5).fill(57000));
});

test('a later quota stop preserves earlier detailed articles and never calls another writer',async t=>{
  const dir=root(t);let calls=0;
  mockApi(t,body=>{
    calls++;
    if(calls>2)return Response.json({error:{code:'insufficient_quota'}},{status:429});
    const input=JSON.parse(body.input[1].content);
    if(input.drafts)return completed({reviews:input.drafts.map(approveSections)},[]);
    const entries=Object.entries(input.candidate_pairs);
    return completed({decisions:Object.fromEntries(entries.map(([k],i)=>[k,i?'different_event':'drafted'])),
      stories:[longForm(0,entries[0][1])]},[]);
  });
  const result=await runEdition({root:dir,clock:()=>now,scheduled:true,
    ask:productionRequests(()=>{},()=>{},12),collect:req=>req.exclude_keys.length?emptyScan():evidenceSet(req,24)});
  assert.equal(calls,3);
  assert.equal(result.added.length,1);
  assert.equal(progress(JSON.parse(readFileSync(join(dir,'data/ptd-ai-news.json'))).items,now).remaining,9);
});

test('an explicit service restriction stops a scheduled edition before a second writer can start',async t=>{
  const dir=root(t);let calls=0;
  mockApi(t,()=>{
    calls++;
    if(calls===1)return completed({decisions:{P1_P2:'drafted'},stories:[longForm()]},[]);
    return Response.json({error:{code:'insufficient_quota'}},{status:429});
  });
  await assert.rejects(runEdition({root:dir,clock:()=>now,scheduled:true,collect:req=>req.exclude_keys.length?emptyScan():currentReport()}),/HTTP 429/);
  assert.equal(calls,2);assert(!existsSync(join(dir,'data')));
});
import './ptd_coverage.test.mjs';

test('an expired Eastern date cannot silently create tomorrow’s edition',async t=>{
  const dir=root(t);
  let tick=Date.parse('2026-12-20T04:59:00Z');
  const ask=(_sys,input)=>{
    if(!input.drafts)return {value:{decisions:{P1_P2:'drafted'},stories:[longForm()]}};
    tick+=120000;
    return {value:{reviews:input.drafts.map(approveSections)}};
  };
  await assert.rejects(runEdition({scheduled:true,root:dir,clock:()=>tick,ask,
    collect:req=>req.exclude_keys.length?emptyScan():evidenceSet(req,1)}),/date changed/);
  assert(!existsSync(join(dir,'data')));
});
test('identical prose from another pair with a changed title cannot fill another slot',()=>{
  const previous={...draft,title:'A community project in Lyon enters its next phase',sources:[]};
  assert.equal(validate(draft,seen,[previous],now),null);
  assert(validate({...draft,paragraphs:fixtureBody('City completes public library')},seen,[previous],now));
});

import {pairFingerprint} from './ptd_verified_news.mjs';
test('only an unchanged held pair is skipped, even if order flips, without closing either outlet',async t=>{
  const dir=root(t),report=currentReport(),logs=[];
  const [left,right]=report.pages;
  const key=pairFingerprint(left,right);
  assert.equal(key,pairFingerprint(right,left));
  const save=process.env.PTD_HELD_PAIRS;
  t.after(()=>{if(save===undefined)delete process.env.PTD_HELD_PAIRS;else process.env.PTD_HELD_PAIRS=save;});
  delete process.env.PTD_HELD_PAIRS;
  t.mock.method(console,'log',(...args)=>logs.push(args.join(' ')));
  let calls=0;
  const ask=()=>{calls++;return {value:{stories:[],decisions:{P1_P2:'different_event'}}};};
  await assert.rejects(publish(dir,now,ask,()=>report),/different events/);
  assert(logs.includes('PTD held pairs v1 '+key));
  process.env.PTD_HELD_PAIRS=key;
  report.pairs=[[1,0]];
  await assert.rejects(publish(dir,now,ask,()=>report),/No usable pair/);
  assert.equal(calls,1);
  left.lines.push('New on-the-record details were added by the newsroom on Saturday afternoon.');
  await assert.rejects(publish(dir,now,ask,()=>report),/different events/);
  assert.equal(calls,2);
  const replacement=currentReport();
  replacement.pages[1].url+="-second-article";
  await assert.rejects(publish(dir,now,ask,()=>replacement),/different events/);
  assert.equal(calls,3);
  assert(!existsSync(join(dir,'data/ptd-ai-news.json')));
});

test('a wording collision can use a second original version only before the independent check',async t=>{
  const report=currentReport(),dir=root(t);
  const alternative={title:directDraft.title,lead:directDraft.paragraphs[0].text,refs:[1,2]};
  const proposed={...directDraft,paragraphs:[{text:report.pages[0].lines.join(' '),refs:[1,2]}],alternative};
  let calls=0;
  const ask=(_s,input,schema,name)=>{
    calls++;
    if(name==='ptd_write_from_sources'){
      assert.deepEqual(schema.properties.stories.items.properties.alternative.required,['title','lead','refs']);
      return {value:{decisions:{P1_P2:'drafted'},stories:[proposed]}};
    }
    assert.equal(input.drafts.length,1);
    assert.deepEqual(input.drafts[0].paragraphs,[directDraft.paragraphs[0]]);
    assert(!('alternative' in input.drafts[0]));
    return {value:{reviews:[passageApproval]}};
  };
  const result=await publish(dir,now,ask,()=>report);
  assert.equal(calls,2);
  assert.equal(result.added.length,1);
  assert.equal(result.added[0].summary,alternative.lead);
  assert(!JSON.stringify(result.added).includes('"alternative"'));
  proposed.alternative={...alternative,lead:proposed.paragraphs[0].text};
  await assert.rejects(publish(root(t),now,ask,()=>report),/source wording/);
  proposed.alternative={...alternative,refs:[1]};
  await assert.rejects(publish(root(t),now,ask,()=>report),/paragraph citations/);
  assert.equal(calls,4);
  proposed.alternative=alternative;
  const decline=(...args)=>args[3]==='ptd_review_from_sources'?
    {value:{reviews:[{...passageApproval,approved:false,reason:'unsupported_claim'}]}}:ask(...args);
  await assert.rejects(publish(root(t),now,decline,()=>report),/claim not supported/);
});

test('dated context and two full passages survive a crowded writer packet without exceeding 32000 characters',async()=>{
  const report=sampleReport(36);
  report.pairs=Array.from({length:18},(_,i)=>[2*i,2*i+1]);
  for(const [i,p] of report.pages.entries()){
    p.lines=i%2?['Classes began in a newly constructed building in the city.'.padEnd(370,'v'),
      'Witnesses reported prices declined 12 percent in the market 10 miles away.'.padEnd(435,'w'),
      'On Saturday, local children joined teachers at their new school.'.padEnd(460,'u')]:
      ['Local students arrived to see a new school building.'.padEnd(370,'x'),
      'An interview confirmed costs declined 12 percent in the market 10 miles away.'.padEnd(435,'y'),
      'The school building opened on Saturday for the first time.'.padEnd(460,'z')];
  }
  const pack=await preflight({used_keys:[]},now,()=>report);
  assert.equal(pack.cards.length,36);
  assert(pack.cards.every(p=>p.passages.length>=2&&p.passages.some(x=>x.text.includes('Saturday'))));
  assert(pack.cards.flatMap(p=>p.passages).map(x=>x.text).join('').length<=32000);
});

test('a restricted slot shrinks the writing packet without dropping the independent reviewer',async t=>{
  const report=sampleReport(24);
  report.pairs=Array.from({length:12},(_,i)=>[2*i,2*i+1]);
  for(const p of report.pages)p.lines=[p.lines[0].padEnd(470,'x'),p.lines[1].padEnd(413,'x')];
  const prior={items:[],used_keys:[]};
  const full=await preflight(prior,now,()=>report);
  process.env.PTD_NEWS_COMPACT='1';
  t.after(()=>{delete process.env.PTD_NEWS_COMPACT;});
  const reduced=await preflight(prior,now,()=>report);
  assert.equal(full.pairs.length,12);
  assert(reduced.pairs.length>=5&&reduced.pairs.length<full.pairs.length);
  assert(reduced.cards.every(p=>p.passages.length>=2));
  assert(reduced.cards.flatMap(x=>x.passages).map(p=>p.text).join('').length<=12000);
  const stages=[];
  mockApi(t,body=>{
    assert(body.max_output_tokens<10000);
    assert.equal(body.tools,undefined);
    stages.push(body.text.format.name);
    return completed(stages.length===1?{decisions:{P1_P2:'drafted'},stories:[directDraft]}:
      {reviews:[{...passageApproval,approved:false,reason:'not_independent'}]},[]);
  });
  const dir=root(t);
  await assert.rejects(publish(dir,now,searchAPI,currentReport),/sources not independent/);
  assert(!existsSync(join(dir,'data/ptd-ai-news.json')));
  assert.deepEqual(stages,['ptd_write_from_sources','ptd_review_from_sources']);
});

test('a quota error masked by a generic code is a hard stop, even with Retry-After',async t=>{
  let calls=0;
  mockApi(t,()=>{calls++;return Response.json({error:{code:'rate_limit_exceeded',type:'insufficient_quota',
    message:'secret upstream explanation'}},{status:429,headers:{'Retry-After':'1'}});});
  const ask=productionRequests(()=>assert.fail('no retry on quota'));
  await assert.rejects(publish(root(t),now,ask,currentReport),
    e=>/quota unavailable/.test(e.message)&&!e.message.includes('secret upstream'));
  assert.equal(calls,1);
});

test('compact drafting keeps dated reporting in Spanish and Portuguese and a direct account in context',async()=>{
  const report=sampleReport(14);
  report.pairs=Array.from({length:7},(_,n)=>[n*2,n*2+1]);
  const dateLines=['La ceremonia de apertura se celebró el 19 de diciembre en el edificio del barrio.',
    'O evento de abertura ocorreu no sábado, com a presença dos vizinhos do bairro.'];
  const direct=['Testigos dijeron a los periodistas que se abrieron las puertas antes del mediodía.',
    'Testemunhas disseram aos repórteres que a entrada ficou aberta ao público.'];
  for(const [i,p] of report.pages.entries()){
    p.lines=[p.lines[0].padEnd(300,'x'),
      ('More background on the library building and its design. ').repeat(8),
      ('An earlier announcement included a timeline of the project. ').repeat(7),
      dateLines[i%2],direct[i%2]];
  }
  const pool=await preflight({items:[]},now,()=>report,{},false,null,false,true);
  assert(pool.cards.length>=10);
  assert(pool.cards.flatMap(p=>p.passages).map(x=>x.text).join('').length<=12000);
  for(const card of pool.cards){
    const text=card.passages.map(p=>p.text);
    assert(text.some(t=>dateLines.includes(t)));
    assert(text.some(t=>direct.includes(t)));
  }
});

test('a further account of one event reaches the writer ahead of unrelated reports sharing a place',async()=>{
  const report=sampleReport(15),stats={};
  report.pairs=[[0,1],[0,2],...Array.from({length:6},(_,i)=>[3+2*i,4+2*i])];
  const strong=[
    ['Weston approves a tram extension','The local council approved a tram extension to the northern district of Weston on Saturday.'],
    ['Council gives Weston tram line the go-ahead','On Saturday the Weston council authorized the extension of the tram service to the northern district.'],
    ['Approval for the northern Weston tram line','Our reporters saw Weston lawmakers vote on Saturday to approve a tram extension in the northern district.']
  ];
  for(const [i,p] of report.pages.entries()){
    const [heading,lead]=strong[i]||(i%2?
      ['Weston mayor signs rail agreement','The mayor of Weston signed a rail agreement on Saturday in the crowded central plaza.']:
      ['Weston mayor rejects rail proposal','In the crowded central plaza on Saturday, the Weston mayor rejected the rail proposal.']);
    p.heading=heading;
    p.lines=[lead.padEnd(460,'x'),('Other points in document '+i+'. ').padEnd(428,'y')];
  }
  const pool=await preflight({items:[]},now,()=>report,stats,false,null,false,true);
  assert.equal(stats.matched,2);
  assert.deepEqual(new Set(pool.cards.slice(0,3).map(p=>p.heading)),new Set(strong.map(([h])=>h)));
  assert.equal(pool.pairs.slice(0,2).flat().filter(p=>p==='P1').length,2);
  assert(pool.pairs.length>2);
});

test('a prewritten shorter version is independently reviewed in the same request, never overriding a substantive veto',async t=>{
  const alternative={title:'Lyon residents gain access to a new library',
    lead:'On Saturday, a public reading facility began lending books to residents of Lyon, with space available for study.',refs:[1,2]};
  for(const [reason,approved,receipt,expected] of [
    ['too_close_to_source',true,'valid',true],
    ['unsupported_optional_detail',true,'valid',true],
    ['unsupported_claim',true,'valid',false],
    ['not_independent',true,'valid',false],
    ['date_mismatch',true,'valid',false],
    ['too_close_to_source',true,'wrong',false],
    ['too_close_to_source',false,'valid',false],
    ['too_close_to_source',true,'missing',false]
  ]){
    const dir=root(t),stats={},calls=[];
    const ask=(_s,input,schema,name)=>{
      calls.push(name);
      if(name==='ptd_write_from_sources')return {value:{decisions:{P1_P2:'drafted'},stories:[{...directDraft,alternative}]}};
      const d=input.drafts[0];
      assert.equal(d.title,directDraft.title);
      assert.deepEqual(d.alternative,{title:alternative.title,paragraphs:[{text:alternative.lead,refs:[1,2]}]});
      assert(schema.properties.reviews.items.properties.alternative);
      const alt={...decide(d,approved?'verified':'too_close_to_source')};
      delete alt.id;
      if(receipt==='wrong')alt.supporting_passages=['D9S1.1','D9S2.1'];
      if(receipt==='missing')delete alt.supporting_passages;
      return {value:{reviews:[{...decide(d,reason),alternative:alt}]}};
    };
    if(expected){
      const result=await publish(dir,now,ask,currentReport,stats);
      assert.equal(result.added.length,1);
      assert.equal(result.added[0].title,alternative.title);
      assert.equal(result.added[0].summary,alternative.lead);
      assert.equal(stats.alternative_approved,1);
      const feed=JSON.parse(readFileSync(join(dir,'data/ptd-ai-news.json')));
      assert.equal(feed.items.length,1);
      assert.equal(feed.items[0].title,alternative.title);
      assert(!JSON.stringify(feed).includes('"alternative"'));
      assert.equal(feed.used_keys.length,2);
    }else{
      await assert.rejects(publish(dir,now,ask,currentReport,stats),/No independently reviewed drafts approved/);
      assert(!existsSync(join(dir,'ai-news')));
    }
    assert.deepEqual(calls,['ptd_write_from_sources','ptd_review_from_sources']);
  }
});

test('repeat partners cannot crowd out distinct candidate pairs',async()=>{
  const report=sampleReport(12);
  report.pairs=[...Array.from({length:7},(_,i)=>[0,i+1]),[8,9],[10,11]];
  const pool=await preflight({items:[]},now,()=>report);
  const hub=pool.cards.find(p=>p.heading===report.pages[0].heading&&p.publisher===new URL(report.pages[0].url).hostname.replace(/^www\./,''));
  assert(hub);
  assert(pool.pairs.filter(pair=>pair.includes(hub.id)).length<=3);
  assert(pool.pairs.length>=4);
});
