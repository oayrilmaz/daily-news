import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {readBriefing} from './ptd_briefing.mjs';
import {page} from './ptd_verified_news.mjs';
import '../assets/ptd-catalog.js';
import '../assets/ptd-world.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const rows=readBriefing(root);
const W=globalThis.PTDWorld;
const now=Date.parse('2026-12-21T19:55:00Z');
const regions=lst=>new Set(lst.map(x=>globalThis.PTDCatalog.byCode.get(x.countries[0]).regions[0]));
test('Desk articles have separate labels, event dates, links and no automated approval claim',()=>{
  assert.equal(rows.length,12);
  assert.equal(regions(rows).size,7);
  for(const row of rows){
    assert.equal(readFileSync(root+row.share,'utf8').replace(/\r\n/g,'\n'),page(row));
    assert.equal(row.evidence,undefined);
    assert.equal(row.published_at,undefined);
    assert.ok(row.event_date<=row.as_of.slice(0,10));
    assert.doesNotMatch(page(row),/by automated review/);
    assert.throws(()=>page({...row,title:'unreviewed edit'}));
  }
});
test('First ten results represent all seven regions and roll off after a day',()=>{
  assert.equal(W.top(rows,now).length,10);
  assert.equal(regions(W.top(rows,now)).size,7);
  assert.equal(W.top(rows,now+86400000).length,0);
  assert.equal(W.top(rows,now-86400000).length,0);
  assert.equal(W.merge([],rows).length,12);
});
test('Automated articles win over repeated coverage and different events still appear',()=>{
  const same={...rows[0],type:'ai_news',published_at:rows[0].as_of,share:'/ai-news/'+('f'.repeat(24))+'.html'};
  assert.equal(W.merge([same],rows).length,12);
  assert.equal(W.merge([same],rows)[0],same);
  assert.equal(W.merge([{...same,title:'Netanyahu supporters clash with police at Tel Aviv protest'}],rows).length,13);
  assert.equal(W.merge([],rows.concat(rows)).length,12);
});
test('Digest prompts stay local, named places, other dates and private questions stay with Ask',()=>{
  for(const q of ["please share today's global developments.",'I need to see the global top news please!', 'Today’s headlines', 'What is happening around the world today?', 'World news', 'Top global stories'])
    assert.ok(W.globalRequest(q),q);
  for(const q of ['What is the world?', 'What are the latest developments in Ghana?', 'My top stories', 'Top news 2013', 'What does this news mean for me?', 'What did I ask last night?', 'today','世界 world news','US news today'])
    assert.ok(!W.globalRequest(q),q);
});
test('Only fixed public URLs are requested and a modified special edition fails closed',async t=>{
  const raw=readFileSync(root+'/data/ptd-world-briefs.json','utf8');
  let body=raw;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'/data/ptd-world-briefs.json');
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.body,undefined);
    return new Response(body);
  });
  assert.deepEqual(await W.read(true,now),rows);
  body=raw.replace(rows[0].title,'Unreviewed');
  await assert.rejects(W.read(true,now),/Unexpected briefing/);
});
