import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {sameNewsEvent} from './ptd_events.mjs';
import {deskStory} from './ptd_desk.mjs';

test('combine different angles of one attack while allowing unrelated news in the same countries',()=>{
  const event={event_date:'2027-01-02',countries:['US','IR','IL']};
  const a={...event,title:'US and Israel launch strikes on Iran',
    summary:'Tehran and other cities came under attack as the United States and Israel resumed a military campaign.'};
  const b={...event,title:'Iran retaliates after American and Israeli airstrikes',
    summary:'Iran launched missiles after the raids on Tehran by Israel and the United States.'};
  assert(sameNewsEvent(a,b));
  assert(!sameNewsEvent(a,{...event,title:'Iran and US join Israeli researchers in a global water survey'}));
  assert(!sameNewsEvent(a,{...b,event_date:'2027-01-12'}));
});

const previous=JSON.parse(readFileSync(new URL('../data/ptd-ai-news.json',import.meta.url))).items;
const fixture=previous.find(x=>x.id==='c017a82e6b712f24c1c0dd77');
const now=Date.parse(fixture.published_at);
function reviewed(){
  const {title,place,category:topic,countries,event_date,paragraphs,why_it_matters}=fixture;
  const story={title,place,topic,countries,event_date,paragraphs:paragraphs.map(p=>p.text),why_it_matters,
    sources:['a','b'].map(origin=>({url:'https://'+origin+'.example/story',origin,kind:'reporting',date:event_date,note:'test only'})),
    event_key:'test-only-event',writer:'writer'};
  const digest=createHash('sha256').update(JSON.stringify(story)).digest('hex');
  return {...story,review:{approved:true,reviewer:'editor',sections:Array.from({length:5},()=>[1,2]),digest}};
}
test('desk packaging checks approval, all five sections, duplicate incidents and private fields',()=>{
  const item=reviewed(),used=new Set();
  const row=deskStory(item,now,[],used);
  assert.equal(row.evidence,'desk_review_v1');
  assert(!JSON.stringify(row).includes('.example'));
  assert.throws(()=>deskStory(item,now,[],used),/used/);
  assert.throws(()=>deskStory(item,now,previous,new Set()),/covered/);
  for(const change of [
    x=>x.title+=' edited',
    x=>x.review.reviewer=x.writer,
    x=>x.review.approved=false,
    x=>x.review.sections.pop(),
    x=>x.review.sections[4]=[1,1],
    x=>x.review.sections[0]=[1,3]
  ]){
    const invalid=reviewed();
    change(invalid);
    assert.throws(()=>deskStory(invalid,now,[],new Set()));
  }
});
