// The front page and delivery audit use Eastern publication days. Event
// freshness and source dates are separate and remain on the editorial clock.
import '../assets/ptd-catalog.js';
import {isOriginal} from './ptd_original.mjs';
const {subjects,regions,byCode}=globalThis.PTDCatalog;
const clock=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',dateStyle:'short'});
export const editionDay=time=>clock.format(new Date(time));
export const TARGET=12;

export function progress(items,now){
  const day=editionDay(now),ids=new Set(),topics=new Set(),places=new Set();
  for(const item of items){
    if(!isOriginal(item)||ids.has(item.id)||!Number.isFinite(Date.parse(item.published_at))||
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
  ['World affairs','Europe','news.sky.com/world','www.independent.co.uk/news/world','www.rte.ie/news/world/',
    'www.euractiv.com/sections/global-europe/','www.politico.eu/section/politics/','www.rfi.fr/en/international/'],
  ['Politics','Asia','www.ndtv.com/world-news','www.hindustantimes.com/world-news','www.indiatoday.in/world',
    'www.businesstoday.in/world','www.koreatimes.co.kr/world','www.taipeitimes.com/News/world','www.taiwannews.com.tw/en/cat/foreign'],
  ['World affairs','Middle East','www.thenationalnews.com/news/mena/','www.timesofisrael.com/israel-and-the-region/',
    'www.jpost.com/middle-east','www.middleeasteye.net/news','www.al-monitor.com/originals'],
  ['Society & law','Africa','www.vanguardngr.com/category/national-news/','punchng.com/topics/news/',
    'www.channelstv.com/category/local/','www.the-star.co.ke/news/','www.standardmedia.co.ke/national',
    'www.sabcnews.com/sabcnews/category/africa/','www.africanews.com/africa/'],
  ['World affairs','South America','en.mercopress.com/latin-america','brazilian.report/politics/',
    'batimes.com.ar/news/latin-america','colombiareports.com/colombia-news/'],
  ['Travel & lifestyle','Central America & Caribbean','ticotimes.net/categories/costa-rica-news',
    'www.jamaicaobserver.com/category/news/','dominicantoday.com/dr/local/'],
  ['Politics','North America','www.upi.com/Top_News/World-News/','www.nbcnews.com/world','abcnews.go.com/International',
    'www.politico.com/news','www.cnn.com/world','www.ctvnews.ca/world/','www.citynews.ca/world/'],
  ['Sports','Oceania','www.abc.net.au/news/sport','www.9news.com.au/world','www.1news.co.nz/sport/',
    'www.cricket.com.au/news','www.espncricinfo.com/cricket-news','www.icc-cricket.com/news','www.cricbuzz.com/cricket-news'],
  ['Sports','','www.cbssports.com/nfl/news/','www.nbcsports.com/nfl','www.si.com/nfl','www.goal.com/en/news','www.premierleague.com/en/news'],
  ['Business & economy','','www.cnbc.com/world/','www.marketwatch.com/economy-politics','www.investing.com/news/economy',
    'www.business-standard.com/world-news','economictimes.indiatimes.com/news/international'],
  ['Technology','','www.engadget.com/big-tech/','www.theverge.com/tech','www.wired.com/category/business/',
    'www.techradar.com/news','www.zdnet.com/news/','www.theguardian.com/technology','www.macrumors.com/roundup/iphone/','9to5mac.com/guides/apple/'],
  ['Science & space','','www.space.com/space-exploration','spacenews.com/section/news/','www.sciencedaily.com/news/space_time/',
    'phys.org/space-news/','www.sciencenews.org/topic/space','www.sciencealert.com/space'],
  ['Climate & environment','','www.carbonbrief.org/category/science/','insideclimatenews.org/news/','news.mongabay.com/list/climate-change/'],
  ['Energy & power','','www.utilitydive.com/news/','www.power-technology.com/news/','www.renewableenergyworld.com/solar/',
    'www.pv-magazine.com/category/markets-policy/','www.offshorewind.biz/news/'],
  ['Health','','www.statnews.com/category/health/','www.medicalnewstoday.com/news','www.cidrap.umn.edu/news',
    'www.medscape.com/publichealth/news','www.news-medical.net/medical/news'],
  ['Arts & entertainment','','deadline.com/v/film/','www.billboard.com/c/music/music-news/','pitchfork.com/news/',
    'www.nme.com/news/music','www.rollingstone.com/music/music-news/','www.thewrap.com/category/film/'],
  ['Education','','www.edweek.org/policy-politics','www.highereddive.com/news/','www.insidehighered.com/news','www.timeshighereducation.com/news'],
  ['Transport','','www.flightglobal.com/news','simpleflying.com/category/aviation-news/','www.railwaygazette.com/news',
    'www.railway-technology.com/news/','www.aerotime.aero/articles'],
  ['Travel & lifestyle','','skift.com/news/','www.travelweekly.com/Travel-News','www.travelandleisure.com/travel-news'],
  ['Other news','','www.smithsonianmag.com/smart-news/','www.livescience.com/news']
];
export const deskInfo=new Map(desks.flatMap(([topic,region,...urls])=>urls.map(path=>['https://'+path,{topic,region}])));
export const deskHosts=[...new Set([...deskInfo.keys()].map(u=>new URL(u).hostname.replace(/^www\./,'')))];

export function specialists(now,backup,gaps,sections,available){
  const taken=new Set(sections.map(u=>new URL(u).hostname));
  const rotation=Math.floor(now/14400000)+Number(backup);
  const groups=desks.map(([topic,region,...urls],i)=>{
    const urlsInOrder=urls.slice(rotation%urls.length).concat(urls.slice(0,rotation%urls.length));
    return {weight:2*Number(gaps.missing_topics.includes(topic))+Number(gaps.missing_regions.includes(region)),
      index:(i+rotation)%desks.length,urls:urlsInOrder.map(p=>'https://'+p)};
  }).sort((a,b)=>b.weight-a.weight||a.index-b.index);
  const list=[];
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
