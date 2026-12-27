import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,mkdirSync,writeFileSync,copyFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {renderIndex,runAnalysis,verifyAnalyses,validateScenarios,published} from './ptd_analysis.mjs';
import {analysisModel} from './generate_ai_news.js';
import {progress} from './ptd_coverage.mjs';
const now=Date.parse('2026-12-28T04:15:00Z');
function makeInput(input){
  const topics=input.text.format.schema.properties.items.items.properties.topic.enum;
  return {items:topics.map(topic=>({
    topic,title:'How might the choices for '+topic+' shift?',
    scenario:'If the timelines for '+topic+' changed, local operators could face competing schedules.',
    impact:'Planning for '+topic+' might need an additional round of public feedback.',
    watch:'Compare the different timelines proposed for '+topic+'.'
  }))};
}
function start(t){
  const dir=mkdtempSync(join(tmpdir(),'ptd-analysis-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for(const folder of ['data','analysis'])mkdirSync(join(dir,folder));
  copyFileSync('data/ptd-editions-v1.json',join(dir,'data/ptd-editions-v1.json'));
  writeFileSync(join(dir,'analysis/index.html'),renderIndex(dir));
  return dir;
}
test('scenario reader keeps real dates and a separate, reproducible publication path',async t=>{
  const dir=start(t),read=file=>readFileSync(join(dir,'analysis',file),'utf8');
  const initial=read('index.html');
  assert.match(initial,/From the archive/);
  assert.match(initial,/December 19, 2026/);
  assert.equal(initial.split('<li>').length-1,10);
  assert(!initial.includes('2026-12-27'));
  const ask=input=>{
    assert.equal(input.model,analysisModel());
    assert(!input.tools&&!input.store);
    assert.match(input.input[0].content,/Transmission and substations/);
    return makeInput(input);
  };
  assert(await runAnalysis(dir,ask,()=>now));
  const json=JSON.parse(read('editions/2026-12-27.json'));
  assert.equal(json.items.length,10);
  assert.equal(progress(json.items,now).count,0);
  assert.equal(json.kind,'ai_scenario');
  assert.match(read('index.html'),/December 27, 2026/);
  assert.match(read('index.html'),/December 19, 2026/);
  assert.equal(read('2026-12-27.html').split('<article ').length-1,10);
  assert(!read('2026-12-27.html').includes('AI NEWS'));
  assert.deepEqual(readdirSync(join(dir,'data')),['ptd-editions-v1.json']);
  const served=url=>new Response(read(url.endsWith('/')?'index.html':'2026-12-27.html'));
  await published(dir,served);
  await assert.rejects(published(dir,url=>url.endsWith('/')?served(url):new Response(initial)));
  assert.equal(await runAnalysis(dir,()=>assert.fail('second call'),()=>now+1000),false);
  await assert.rejects(runAnalysis(dir,ask,()=>now+86400000));
  verifyAnalyses(dir);
});
test('holds, service errors and midnight crossings cannot produce a new edition',async t=>{
  const dir=start(t);
  const scenarios=await runAnalysis(dir,input=>{throw Error('unavailable');},()=>now).catch(e=>e.message);
  assert.equal(scenarios,'unavailable');
  for(const change of [{scenario:'The current grid expansion was confirmed yesterday.'},{title:'Unsuitable item <script> alert'},
    {title:'How could a grid contract worth $100m affect manufacturing?'},{topic:'Celebrity gossip'},{evidence:'source_review_v2'}]){
    await assert.rejects(runAnalysis(dir,input=>{
      const data=makeInput(input);
      Object.assign(data.items[0],change);
      return data;
    },()=>now));
  }
  const clock=[now,now+3600000];
  await assert.rejects(runAnalysis(dir,makeInput,()=>clock.shift()));
  assert.throws(()=>validateScenarios({items:[]}));
  verifyAnalyses(dir);
  assert.deepEqual(readdirSync(join(dir,'analysis')),['index.html']);
});
