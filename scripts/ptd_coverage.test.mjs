import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deskInfo,prioritizeGaps,progress,specialists} from './ptd_coverage.mjs';

test('paired general newsrooms rotate together, favor gaps and respect host refusals',()=>{
  const start=Date.parse('2026-12-26T00:00:00Z'),gaps=progress([],start);
  const day=[];
  for(let turn=0;turn<12;turn++){
    const indexes=specialists(start+turn*14400000,!!(turn%2),gaps,[],()=>true);
    const pair=indexes.filter(url=>/^https:\/\/www\.(hindustantimes\.com|indiatoday\.in)\//.test(url));
    assert.equal(pair.length,2);
    const [a,b]=pair.map(url=>deskInfo.get(url).topic);
    assert.equal(a,b);
    day.push(a);
    assert.equal(indexes.length,64);
    assert.equal(new Set(indexes.map(u=>new URL(u).hostname)).size,64);
  }
  assert.deepEqual(new Set(day),new Set(['World affairs','Business & economy','Technology','Education',
    'Arts & entertainment','Society & law']));
  for(const calls of [day.slice(0,6),day.slice(6)])assert.equal(calls.filter(x=>x==='World affairs').length,2);
  const education={...gaps,missing_topics:['Education']};
  const indexes=specialists(start,true,education,[],u=>!u.includes('hindustantimes.com'));
  assert(!indexes.some(u=>u.includes('hindustantimes.com')));
  assert(indexes.includes('https://www.indiatoday.in/education-today'));
  const fixed='https://www.indiatoday.in/world';
  const covered=specialists(start,true,education,[fixed],()=>true);
  assert(!covered.some(u=>u.includes('indiatoday.in')));
});

test('uncovered subjects retain a disjoint candidate before article and evidence cutoffs',()=>{
  const page=(section,id)=>({section,url:new URL('/news/'+id,section).href});
  const pair=(a,b,quality=20)=>({pages:[a,b],quality,words:new Set(['event','result','place'])});
  const health='https://www.healthline.com/health-news',medicine='https://medicalxpress.com/health-news/';
  const education='https://www.chalkbeat.org/news/',general='https://www.rte.ie/news/world/';
  const others=Array.from({length:130},(_,i)=>pair(page(general,i),page('https://www.dw.com/en/',i),40));
  const shared=page('https://www.dw.com/en/','shared');
  const first=pair(page(health,1),shared,26),repeat=pair(page(health,2),page(medicine,2),25);
  const colliding=pair(page(education,3),shared,24),fresh=pair(page(education,4),page('https://www.dw.com/en/',4));
  const all=[...others,first,repeat,colliding,fresh];
  const ranked=prioritizeGaps(all,{missing_topics:['Health','Education']});
  assert.deepEqual(ranked.filter(x=>x.reserved).map(x=>x.pages),[first.pages,fresh.pages]);
  assert.equal(ranked[0].words,first.words);
  assert.equal(ranked[1].pages,fresh.pages);
  assert.equal(ranked.length,all.length);
  assert.equal(ranked[2],others[0]);
  assert(!all.some(o=>o.reserved));
  assert.deepEqual(prioritizeGaps(all,{missing_topics:[]}),all);
  const weak={...first,words:new Set(['place'])};
  assert.equal(prioritizeGaps([weak],{missing_topics:['Health']})[0],weak);
});

test('a second chance in the same eight hours uses different regional sections',()=>{
  const start=Date.parse('2026-12-26T00:00:00Z'),gaps=progress([],start);
  const at=(hours,backup=false)=>specialists(start+hours*3600000,backup,gaps,[],()=>true);
  const first=at(0),later=at(4),second=at(0,true),last=at(4,true);
  for(const url of ['https://www.infobae.com/sociedad/','https://www.eldiario.com.ar/category/actualidad/',
    'https://punchng.com/topics/news/','https://guardian.ng/category/news/'])assert(first.includes(url));
  assert(second.includes('https://yourhalifaxnow.ca/news/'));
  assert(later.includes('https://www.standard.co.uk/business/business-news'));
  assert(last.includes('https://www.perthnow.com.au/wa/bushfires'));
  assert(!later.includes('https://www.infobae.com/sociedad/'));
  const denied=specialists(start,false,gaps,[],url=>new URL(url).hostname!=='guardian.ng');
  assert(!denied.some(url=>new URL(url).hostname==='guardian.ng'));
});

test('a weak topic match cannot take a reserved slot from another subject or an event match',()=>{
  const make=(n,rank)=>({pages:[{url:'health'+n,section:'https://www.healthline.com/health-news'},
    {url:'other'+n,section:'https://medicalxpress.com/health-news/'}],words:new Set(['clinic','health','nurse']),rank});
  const a=make(1,-8),b=make(2,3);
  const ranked=prioritizeGaps([a,b],{missing_topics:['Health']});
  assert.equal(ranked[0].pages,b.pages);
  assert.equal(ranked[0].reserved,true);
  assert.equal(ranked[1],a);
});

test('corresponding world and national desks run together while specialists rotate',()=>{
  const start=Date.parse('2026-12-26T00:00:00Z'),gaps=progress([],start);
  const energy=new Set(),beats=new Set();
  const global='https://globalnews.ca/world/';
  for(let i=0;i<18;i++){
    const at=start+i*14400000;
    const desks=specialists(at,!!(i%2),gaps,[global],()=>true);
    assert.equal(new Set(desks.map(u=>new URL(u).hostname)).size,64);
    assert(desks.includes('https://www.rte.ie/news/world/'));
    for(const url of desks)if(deskInfo.get(url).topic==='Energy & power')energy.add(url);
    for(const [path,section] of [['india-news','national'],['world-news','international']]){
      if(!desks.includes('https://www.hindustantimes.com/'+path))continue;
      beats.add(path);
      assert(desks.includes('https://www.thehansindia.com/news/'+section));
    }
  }
  assert.equal(beats.size,2);
  assert.equal(energy.size,6);
  const blocked=specialists(start,false,gaps,[global],u=>!u.includes('www.rte.ie'));
  assert(!blocked.some(u=>u.includes('www.rte.ie')));
});
