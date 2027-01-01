import test from 'node:test';
import assert from 'node:assert/strict';
import {rankEvidence} from './ptd_pair_rank.mjs';

const page=(heading,lead,extra={})=>({heading,lines:[lead],wires:[],date:'2026-12-27',...extra});
const a=page('Mayor Green approves tram extension in Weston',
  'Mayor Green approved the tram extension in Weston on Sunday following a public hearing.');
const b=page('Weston gives tram route approval',
  'The tram extension secured approval from Weston mayor Green on Sunday amid a debate on operating costs.');
const act=page('Weston mayor endorses tram route',
  'The tram extension secured approval from Weston mayor Green on Sunday amid a debate on operating costs.');
const lead=(p,line)=>({...p,lines:[line,...p.lines.slice(1)]});
const score=(p,q)=>rankEvidence(p,q).score;

test('a shared event has priority over the same actor performing another act',()=>{
  const rejects=page('Mayor Green vetoes tram extension in Weston',
    'Weston mayor Green blocked the tram extension on Sunday despite support from business owners.');
  const separate=page('Mayor Green approves a harbour bridge in Weston',
    'In Weston on Sunday, Mayor Green authorised funding for a new harbour bridge.');
  assert.ok(score(a,act)>score(a,b));
  for(const other of [rejects,separate]){
    assert.ok(score(a,other)<0);
    assert.ok(score(a,other)<score(a,b));
  }
  assert.equal(rankEvidence(a,rejects).reason,'different headline actions');
});

test('shared background below the opening is insufficient evidence of a common focus',()=>{
  const unrelated=page('Port workers prepare strike ballot',
    'Union members will vote on Sunday amid prolonged negotiations.');
  unrelated.lines.push('Several ferries face disruption.',...a.lines);
  assert.ok(score(a,unrelated)<0);
  assert.equal(rankEvidence(a,unrelated).reason,'background overlap');
});

test('literal dates in leads outrank coincident publication timestamps',()=>{
  const first=lead(a,'The extension in Weston was approved on December 27.');
  const peer=when=>lead(b,'Approval for the Weston tram extension came '+when+'.');
  const aligned=score(first,peer('on 27 Dec'));
  assert.equal(aligned,score(first,peer('on 2026-12-27')));
  assert.ok(aligned>score(first,peer('today')));
  assert.ok(score(first,peer('today'))>score(first,peer('on December 26')));
  const explicit=lead(a,'Work on the tram extension started on December 27, 2026.');
  assert.ok(score(explicit,peer('on 27 December 2026'))>score(explicit,peer('on 2025-12-27')));
  assert.ok(score(a,b)>score(a,peer('on Monday')));
  assert.equal(score(first,b),score(first,{...b,date:'2026-12-26'}));
});

test('differently worded wire references, including the agency itself, receive lower priority',()=>{
  for(const source of [{wires:['Associated Press']},{url:'https://apnews.com/article/abc'}]){
    const wire={...a,...source};
    const copy=lead(b,b.lines[0]+' This is according to AP.');
    assert.ok(score(wire,copy)<score(wire,b));
    assert.equal(rankEvidence(wire,copy).reason,'shared agency attribution');
  }
});

test('repeated announcement and long copied opening phrases lose priority',()=>{
  const one=lead(a,a.lines[0]+' The council confirmed this in a statement.');
  const two=lead(b,b.lines[0]+' A press release confirmed its decisions.');
  const direct=lead(b,b.lines[0]+' Our reporters interviewed council members on site.');
  assert.ok(score(one,two)<score(one,b));
  assert.ok(score(one,b)<score(one,direct));
  const shared='The proposed line will connect the western suburbs to the downtown shopping centre this winter.';
  const duplicate=rankEvidence({...a,lines:[...a.lines,shared]},{...b,lines:[...b.lines,shared]});
  assert.ok(duplicate.score<score(a,b));
  assert.equal(duplicate.reason,'shared opening text');
});

test('scoring is symmetric, does not mutate inputs and exposes no source text',()=>{
  const cache=new Map();
  const first=structuredClone(a),second=structuredClone(b);
  assert.deepEqual(rankEvidence(first,second,cache),rankEvidence(second,first));
  assert.deepEqual([first,second],[a,b]);
  assert.equal(cache.size,2);
  assert.deepEqual(rankEvidence(second,first,cache),rankEvidence(first,second));
  assert.doesNotMatch(rankEvidence(first,second).reason,/Weston|Green|tram/i);
});

import {passageSupport} from './ptd_pair_rank.mjs';
test('sustained details beat a shared name, repeated background or unrelated figures',()=>{
  const first={...a,lines:[...a.lines,
    'The council voted for 36 extra tram stops near schools and hospitals.',
    'The capital budget sets aside 44 million for the new tracks and signals.']};
  const second={...b,lines:[...b.lines,
    'All 36 stops will serve hospitals and schools along the line.',
    'New signals and tracks account for 44 million of the capital budget.']};
  const generic={...a,lines:[...a.lines,...Array(5).fill('Mayor Green in Weston, 2027.')]};
  const r=passageSupport(first,second);
  assert.ok(r.spread>=2);
  assert.deepEqual(r,passageSupport(second,first));
  assert.ok(r.score>passageSupport(first,generic).score);
  assert.equal(passageSupport(generic,generic).spread,0);
  assert.equal(passageSupport({heading:'',lines:['21 22 23 24']},{heading:'',lines:['21 22 23 24']}).spread,0);
});
