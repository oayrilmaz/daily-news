// Match the actual readers. An empty feed, stale first edition, orphan or
// wrong file must never pass simply because a loop had zero iterations.
import {readFileSync, readdirSync, existsSync, appendFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readBriefing} from './ptd_briefing.mjs';
import {isOriginal} from './ptd_original.mjs';
import {page as articlePage} from './ptd_verified_news.mjs';
import {page as videoPage} from './ptd_global_videos.mjs';
import {checkedLink} from './ptd_youtube.mjs';
import '../assets/ptd-catalog.js';

const {byCode,subjects}=globalThis.PTDCatalog;
const hour=3600000;
function requireCheck(ok,message){if(!ok)throw Error(message);}
function sections(x){
  return subjects.includes(x.category)&&Array.isArray(x.countries)&&x.countries.every(c=>byCode.has(c));
}
function recent(timestamp,limit,now){
  const age=now-Date.parse(timestamp);
  return Number.isFinite(age)&&age>=-300000&&age<limit;
}
export function audit(root,mode='ongoing',now=Date.now()){
  if(!['launch','ongoing','videos','preview'].includes(mode))throw Error('Unknown audit mode');
  const initial=mode==='launch'||mode==='preview';
  const read=file=>readFileSync(join(root,file),'utf8');
  const load=key=>{
    const d=JSON.parse(read('data/ptd-'+key+'.json'));
    requireCheck(d.version===1&&d.public_only===true&&Array.isArray(d.items)&&d.items.length,
      'No approved '+key+' items. Keep the existing site.');
    return d;
  };
  const news=load('ai-news'),videos=load('videos');
  requireCheck(news.edition==='ptd_original_v1','Wrong news edition');
  const listed=new Set();
  for(const n of news.items){
    requireCheck(isOriginal(n)&&sections(n)&&n.title.trim()&&n.paragraphs.every(p=>p.text.trim())&&
      recent(n.published_at,initial?24*hour:Infinity,now),'Invalid or outdated news record');
    requireCheck(!listed.has(n.share),'Duplicate article');
    listed.add(n.share);
    const html=read(n.share.slice(1));
    requireCheck(html===articlePage(n),'Article does not match approved text');
  }
  const briefs=readBriefing(root);
  for(const n of briefs){
    requireCheck(!listed.has(n.share)&&sections(n)&&recent(n.as_of,Infinity,now),'Invalid or overlapping briefing');
    listed.add(n.share);
    requireCheck(read(n.share.slice(1))===articlePage(n),'World brief differs from reviewed text');
  }
  const videoFields='category channel channel_id countries id min_views_met published_at share title url verified_at';
  for(const v of videos.items){
    requireCheck(Object.keys(v).sort().join(' ')===videoFields&&sections(v)&&
      checkedLink(v,Date.parse(v.verified_at))&&v.share==='/media/'+v.id+'.html'&&
      recent(v.published_at,Infinity,Date.parse(v.verified_at))&&
      recent(v.verified_at,mode==='videos'||mode==='preview'?hour:initial?24*hour:Infinity,now),
      'Invalid or outdated video');
    requireCheck(!listed.has(v.share),'Duplicate video');
    listed.add(v.share);
    requireCheck(read(v.share.slice(1))===videoPage(v),'Video page does not match verified metadata');
  }
  for(const dir of ['ai-news','media']){
    requireCheck(existsSync(join(root,dir))&&readdirSync(join(root,dir)).filter(f=>f.endsWith('.html')).every(f=>listed.has('/'+dir+'/'+f)),
      'Unlisted article or video page');
  }
  const expected=news.items.map(x=>'https://ptdtoday.com'+x.share);
  const locations=[...read('sitemap-ptd-news.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);
  requireCheck(locations.length===expected.length&&locations.every((v,i)=>v===expected[i]),'Sitemap mismatch');
  return {articles:news.items.length,videos:videos.items.length,...(briefs.length?{briefs:briefs.length}:{})};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const counts=audit(process.cwd(),process.argv[2]);
  const note='Checked '+counts.articles+' approved articles, '+(counts.briefs||0)+' dated world briefs and '+counts.videos+' verified video records. All reader pages match.';
  console.log(note);
  if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,note+'\n');
}
