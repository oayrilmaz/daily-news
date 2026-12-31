// The daily target and delivery audit use Eastern publication days. Event
// freshness and source dates are separate and remain on the editorial clock.
import '../assets/ptd-catalog.js';
import {isOriginal} from './ptd_original.mjs';
const {subjects,regions,byCode}=globalThis.PTDCatalog;
const clock=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',dateStyle:'short'});
export const editionDay=time=>clock.format(new Date(time));
export const TARGET=10;
export const MAX_EDITION=12;
export function detailed(item){
  return Array.isArray(item?.paragraphs)&&item.paragraphs.length>=4&&
    item.paragraphs.every(p=>typeof p?.text==='string'&&p.text.trim())&&
    item.paragraphs.reduce((n,p)=>n+p.text.trim().split(/\s+/u).length,0)>=180&&
    typeof item.why_it_matters==='string'&&!!item.why_it_matters.trim();
}

export function progress(items,now,{includeBriefs=false}={}){
  const day=editionDay(now),ids=new Set(),topics=new Set(),places=new Set();
  for(const item of items){
    if(!isOriginal(item)||(!includeBriefs&&!detailed(item))||ids.has(item.id)||!Number.isFinite(Date.parse(item.published_at))||
       Date.parse(item.published_at)>now||editionDay(item.published_at)!==day)continue;
    ids.add(item.id);
    topics.add(item.category);
    for(const code of item.countries)for(const region of byCode.get(code)?.regions||[])places.add(region);
  }
  return {day,count:ids.size,remaining:Math.max(0,TARGET-ids.size),
    missing_topics:subjects.filter(s=>!topics.has(s)),
    missing_regions:regions.filter(s=>!places.has(s))};
}

// Fixed section indexes, grouped so a specialist can be corroborated by
// another newsroom covering the same beat. No model-generated addresses.
// Hints influence discovery order only. The writer must classify the event
// from the dated articles, never from the outlet or its country.
const desks=[
  ['World affairs','Europe','www.rte.ie/news/world/','www.euractiv.com/news/','www.euronews.com/my-europe',
    'www.brusselstimes.com/world','www.irishexaminer.com/world/','www.thejournal.ie/world/','www.swissinfo.ch/eng/world/'],
  ['Politics','Asia','www.thehansindia.com/news/international',
    'www.thenews.com.pk/latest/world','tribune.com.pk/world','www.bangkokpost.com/world','www.khmertimeskh.com/category/world/'],
  ['World affairs','Middle East','www.jpost.com/middle-east','www.middleeasteye.net/news','www.al-monitor.com/originals',
    'www.turkiyetoday.com/world/','www.newarab.com/news','www.jordantimes.com/news/region'],
  ['Society & law','Africa','punchng.com/topics/news/','guardian.ng/category/news/nigeria/','www.thisdaylive.com/index.php/category/latest/',
    'www.citizen.digital/news','www.capitalfm.co.ke/news/','www.citizen.co.za/news/','www.iol.co.za/news/'],
  ['World affairs','South America','colombiareports.com/colombia-news/','www.batimes.com.ar/news/argentina',
    'www.riotimesonline.com/brazil-news/','www.infobae.com/america/','elpais.com/america/'],
  ['Travel & lifestyle','Central America & Caribbean','www.jamaicaobserver.com/category/news/',
    'www.caribbeannationalweekly.com/category/caribbean-breaking-news-featured/','www.guardian.co.tt/news','www.nationnews.com/category/news/'],
  ['Politics','North America','www.newsweek.com/world','www.usnews.com/news/world','www.politico.com/news',
    'www.c-span.org/congress/','www.scrippsnews.com/world','thehill.com/policy/international/','www.washingtonexaminer.com/news/world/'],
  ['Sports','Oceania','www.cricket.com.au/news','www.icc-cricket.com/news','www.foxsports.com.au/cricket',
    'www.nzherald.co.nz/sport/cricket/','www.cricket.com/news','www.sportingnews.com/au/cricket/news'],
  ['Sports','','www.goal.com/en/news','www.football365.com/news','www.fourfourtwo.com/news',
    'www.eurosport.com/football/','www.standard.co.uk/sport/football'],
  ['Business & economy','','www.business-standard.com/economy/news','www.financialexpress.com/business/',
    'www.livemint.com/economy','www.businesstoday.in/latest/economy','www.businessinsider.com/economy','finance.yahoo.com/topic/economic-news/'],
  ['Technology','','9to5mac.com/guides/apple/','www.theinformation.com/articles','www.androidauthority.com/news/',
    'www.bleepingcomputer.com/news/technology/','www.techspot.com/news/','www.tomshardware.com/news','venturebeat.com/category/ai/',
    'www.digitaltrends.com/news/','www.gsmarena.com/news.php3','www.androidcentral.com/phones'],
  ['Science & space','','phys.org/space-news/','www.sciencedaily.com/news/space_time/','www.universetoday.com/articles',
    'www.spaceflightinsider.com/category/missions/','spaceflightnow.com/category/news/','www.sci.news/space','scitechdaily.com/news/space/'],
  ['Climate & environment','','news.mongabay.com/list/climate-change/','www.climatechangenews.com/news/','www.ecowatch.com/climate',
    'www.independent.co.uk/climate-change/news','grist.org/climate/','www.noaa.gov/news-features'],
  ['Energy & power','','www.power-technology.com/news/','www.renewableenergyworld.com/solar/',
    'www.power-eng.com/news/','www.powermag.com/category/news/','www.energy-storage.news/category/news/','www.pv-tech.org/category/news/'],
  ['Health','','medicalxpress.com/health-news/','www.healthline.com/health-news','www.medpagetoday.com/infectiousdisease',
    'www.news-medical.net/medical/news','www.fda.gov/news-events/fda-newsroom/press-announcements','www.cdc.gov/media/releases/'],
  ['Arts & entertainment','','www.nme.com/news/music','consequence.net/category/news/','www.stereogum.com/category/news/',
    'www.musicradar.com/news','www.musicbusinessworldwide.com/news/','www.music-news.com/news/UK'],
  ['Education','','www.chalkbeat.org/news/','hechingerreport.org/topics/higher-education/','www.insidehighered.com/news',
    'www.unesco.org/en/articles','www.educationnext.org/category/news/','www.edsurge.com/news'],
  ['Transport','','simpleflying.com/category/aviation-news/','www.railway-technology.com/news/','www.airwaysmag.com/news/',
    'www.aviation24.be/category/airlines/','onemileatatime.com/news/','www.railjournal.com/news/'],
  ['Travel & lifestyle','','thepointsguy.com/news/','www.travelpulse.com/news/airlines-airports','www.lonelyplanet.com/news','www.travelandtourworld.com/news/'],
  ['Other news','','www.goodnewsnetwork.org/category/news/','www.smithsonianmag.com/smart-news/','www.atlasobscura.com/articles']
];
// Keep the two proven general newsrooms on the same beat. The two world
// slots every six scans are staggered between primary and recovery runs.
const world=['World affairs','world-news','world'];
const pairedBeats=[
  ['Business & economy','business','business'],
  ['Technology','technology','technology'],
  ['Education','education','education-today'],
  ['Arts & entertainment','entertainment','entertainment'],
  ['Society & law','india-news','india']
];
const pairedURLs=([,ht,it])=>['https://www.hindustantimes.com/'+ht,'https://www.indiatoday.in/'+it];
// Each four-hour opportunity has two scans. Use different local sections
// when the second opportunity reverses the scan order. Keep broad coverage
// in the other scan. No article addresses, titles or facts are supplied.
export const localPhase=(now,backup)=>2*(Math.floor(now/14400000)%2)+Number(backup);
const regional=[
  [
    ['Society & law','Africa','punchng.com/topics/news/','guardian.ng/category/news/'],
    ['Arts & entertainment','Europe','www.nme.com/news/music','www.itv.com/news/entertainment'],
    ['Society & law','South America','www.infobae.com/sociedad/','www.eldiario.com.ar/category/actualidad/','www.clarin.com/sociedad'],
    ['World affairs','Middle East','www.jpost.com/israel-news','www.timesofisrael.com/israel-inside/']
  ],[
    ['Society & law','North America','yourhalifaxnow.ca/news/'],
    ['Society & law','Asia','www.thehansindia.com/news/national'],
    ['Business & economy','Asia','www.business-standard.com/finance/news'],
    ['World affairs','Asia','www.nippon.com/en/news/'],
    ['Society & law','Africa','www.citizen.co.za/news/','www.enca.com/news']
  ],[
    ['Business & economy','Europe','www.standard.co.uk/business/business-news','www.rte.ie/news/business/'],
    ['Politics','Asia','www.thehansindia.com/news/national','www.nippon.com/en/news/'],
    ['World affairs','South America','www.infobae.com/america/agencias/','www.eldiario.com.ar/category/actualidad/'],
    ['Society & law','Africa','www.citizen.co.za/news/','www.enca.com/news']
  ],[
    ['Climate & environment','Oceania','www.perthnow.com.au/wa/bushfires'],
    ['Society & law','Africa','punchng.com/topics/news/','guardian.ng/category/news/'],
    ['Politics','Europe','www.standard.co.uk/news/uk','www.itv.com/news'],
    ['World affairs','Middle East','www.jpost.com/israel-news','www.timesofisrael.com/israel-inside/']
  ]
];
// Successful public reads from independent coverage checks get first look.
// Robots, paywall, canonical, date and independence checks still apply each time.
const recentReaders=new Set(['www.rte.ie','www.indiatoday.in','www.hindustantimes.com','www.jpost.com','www.middleeasteye.net',
  'punchng.com','www.jamaicaobserver.com','www.cricket.com.au','www.icc-cricket.com','www.goal.com','phys.org',
  'www.nme.com','simpleflying.com']);
export const deskInfo=new Map(desks.flatMap(([topic,region,...urls])=>urls.map(path=>['https://'+path,{topic,region}])));
for(const [topic,region,...urls] of regional.flat())for(const path of urls){
  const url='https://'+path;
  if(!deskInfo.has(url))deskInfo.set(url,{topic,region});
}
for(const beat of [world,...pairedBeats])for(const url of pairedURLs(beat))
  deskInfo.set(url,{topic:beat[0],region:'Asia'});
export const deskHosts=[...new Set([...deskInfo.keys()].map(u=>new URL(u).hostname.replace(/^www\./,'')))];

export function specialists(now,backup,gaps,sections,available){
  const taken=new Set(sections.map(u=>new URL(u).hostname));
  const rotation=2*Math.floor(now/28800000)+Number(backup);
  const groups=desks.map(([topic,region,...urls],i)=>{
    const urlsInOrder=urls.slice(rotation%urls.length).concat(urls.slice(0,rotation%urls.length));
    return {weight:2*Number(gaps.missing_topics.includes(topic))+Number(gaps.missing_regions.includes(region)),
      index:(i+rotation)%desks.length,urls:urlsInOrder.map(p=>'https://'+p).sort((a,b)=>
        Number(recentReaders.has(new URL(b).hostname))-Number(recentReaders.has(new URL(a).hostname)))};
  }).sort((a,b)=>b.weight-a.weight||a.index-b.index);
  const missing=pairedBeats.filter(([topic])=>gaps.missing_topics.includes(topic));
  const turn=rotation-Math.floor(rotation/3)-1;
  const beat=rotation%3===0||!missing.length?world:missing[turn%missing.length];
  const list=pairedURLs(beat).filter(url=>!taken.has(new URL(url).hostname)&&available(url));
  for(const url of list)taken.add(new URL(url).hostname);
  // A regional override can otherwise leave both of these desks without
  // their matching general newsroom. Keep the same host and section limits.
  const peers=[];
  if(beat===world)peers.push('https://www.thehansindia.com/news/international');
  if(beat[1]==='india-news')peers.push('https://www.thehansindia.com/news/national');
  if(sections.includes('https://globalnews.ca/world/'))peers.push('https://www.rte.ie/news/world/');
  for(const url of peers){
    const host=new URL(url).hostname;
    if(!taken.has(host)&&available(url)){list.push(url);taken.add(host);}
  }
  for(const [,,...paths] of regional[localPhase(now,backup)])for(const path of paths){
    const url='https://'+path,host=new URL(url).hostname;
    if(!taken.has(host)&&available(url)){list.push(url);taken.add(host);}
  }
  // Two peers per subject before a third. Previously covered desks rotate
  // behind gaps, but are still eligible to report important new developments.
  for(let round=0;round<8;round++)for(const group of groups){
    const url=group.urls.find(u=>!taken.has(new URL(u).hostname)&&available(u));
    if(!url)continue;
    list.push(url);taken.add(new URL(url).hostname);
    if(list.length===64)return list;
  }
  return list;
}

// Input has already passed body matching, ownership, wire, duplication and
// date checks. Reserve at most one disjoint, high-ranked lead per missing
// subject before trimming the candidate list. The desk is only a hint.
export function prioritizeGaps(options,gaps){
  const missing=new Set(gaps.missing_topics),used=new Set(),reserved=new Set();
  for(const option of options){
    if(!missing.size)break;
    const {pages,words}=option;
    if(option.rank<0||words.size<2||pages.some(p=>used.has(p.url)))continue;
    const hints=pages.map(p=>deskInfo.get(p.section)).filter(Boolean);
    const topic=hints[0]?.topic;
    if(!missing.has(topic)||hints.some(h=>h.topic!==topic))continue;
    // One specialist plus a general report needs stronger direct overlap.
    if(hints.length===1&&words.size<3)continue;
    reserved.add(option);
    missing.delete(topic);
    for(const p of pages)used.add(p.url);
  }
  return [...Array.from(reserved,o=>({...o,reserved:true})),...options.filter(o=>!reserved.has(o))];
}
