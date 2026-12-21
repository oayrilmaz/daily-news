// Official YouTube metadata only. No download, transcripts, screenshots or AI calls.
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {recentVideos,checkedLink,MIN_VIEWS} from './ptd_youtube.mjs';
import '../assets/ptd-catalog.js';
const {countries,subjects}=globalThis.PTDCatalog;
const origin='https://ptdtoday.com',valid=/^[\w-]{11}$/;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const rules=[['Sports',/\b(?:football|soccer|basketball|tennis|cricket|olympics?|world cup|championship|formula 1|nfl|nba|premier league|athlete|tournament)\b/i],['Climate & environment',/\b(?:climate|wildfire|flood|hurricane|cyclone|environment|biodiversity|earthquake|storm|weather)\b/i],['Health',/\b(?:health|hospital|disease|vaccine|medicine|outbreak|medical|cancer)\b/i],['Science & space',/\b(?:space|nasa|astronaut|satellite|science|telescope|moon|mars|research|discovery)\b/i],['Energy & power',/\b(?:electricity|power grid|energy|nuclear|renewables?|oil|gas prices|hvdc|solar|wind power)\b/i],['Technology',/\b(?:ai|artificial intelligence|chip|semiconductor|tech|robot|software|cyber|computing|data center)\b/i],['Business & economy',/\b(?:economy|economic|inflation|market|stocks?|trade|business|bank|finance|tariffs?|jobs|gdp|investment)\b/i],['Politics',/\b(?:election|senate|parliament|president|government|minister|vote|congress|legislation)\b/i],['World affairs',/\b(?:war|diplomacy|ceasefire|summit|united nations|conflict|sanctions|border|peace|international)\b/i],['Arts & entertainment',/\b(?:film|music|movie|festival|museum|art|concert|culture|actor)\b/i],['Education',/\b(?:school|university|education|students|college)\b/i],['Society & law',/\b(?:court|law|justice|housing|society|migration|rights|protest|police)\b/i],['Travel & lifestyle',/\b(?:travel|tourism|lifestyle)\b/i],['Transport',/\b(?:rail|train|aviation|airport|transport|shipping|airline)\b/i]];
const fold=s=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export function classify(v){
 const t=v.title||'', text=fold(t), hay=' '+text+' ';
 if(/\b(?:subscribe|trailer|teaser|webinar|tutorial|unboxing|product demo|promo|commercial|full episode|podcast|best of|livestream|live stream)\b/i.test(t))return null;
 let category=rules.find(([,r])=>r.test(t))?.[0];
 if(!category){if(!['news','business'].includes(v.group))return null;category=v.group==='business'?'Business & economy':'Other news';}
 if(!subjects.includes(category))return null;
 const found=new Set();for(const c of countries){if(['GE','TD','NE','JO','TR','US','GB','CG','CD','KR','KP','CN'].includes(c.code))continue;const name=fold(c.name);if(name.length>=4&&hay.includes(' '+name+' '))found.add(c.code);}
 for(const [code,re] of [['US',/\b(?:United States|U\.S\.|USA|American|Washington DC)\b/i],['GB',/\b(?:United Kingdom|Britain|British|England|Scotland|Wales|UK)\b/i],['TR',/\b(?:Türkiye|Turkish|Turkey)\b/i],['CN',/\b(?:China|Chinese)\b/i],['KR',/\b(?:South Korea|South Korean)\b/i],['KP',/\b(?:North Korea|North Korean)\b/i],['CD',/\b(?:DR Congo|Democratic Republic of the Congo)\b/i],['CG',/\bRepublic of the Congo\b/i]])if(re.test(t))found.add(code);
 if(/\bUS\b|\bU\.S\.(?:\s|$|,)/.test(t))found.add('US');
 if(found.has('CD'))found.delete('CG');
 return {category,countries:[...found].slice(0,12)};
}
export function select(videos,now=Date.now()){
 const out=[],counts=new Map(),days=new Map(),seen=new Set();for(const v of videos){if(!checkedLink(v,now)||seen.has(v.id)||!Number.isFinite(Date.parse(v.published_at))||Date.parse(v.published_at)>now)continue;seen.add(v.id);const geo=classify(v);if(!geo)continue;const day=v.published_at.slice(0,10),key=day+'|'+v.channel_id;if((counts.get(key)||0)>=3||(days.get(day)||0)>=20)continue;counts.set(key,(counts.get(key)||0)+1);days.set(day,(days.get(day)||0)+1);out.push({id:v.id,title:v.title,channel:v.channel,channel_id:v.channel_id,url:v.url,share:'/media/'+v.id+'.html',published_at:v.published_at,verified_at:v.verified_at,min_views_met:MIN_VIEWS,...geo});if(out.length>=120)break;}
 return out;
}
export function page(v){if(!valid.test(v.id)||v.share!=='/media/'+v.id+'.html')throw Error('Invalid video');const url=origin+v.share;return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(v.title)} — PTD Today videos</title><link rel="canonical" href="${url}"><meta name="ptd-article-id" content="${v.share}"><meta name="ptd-topic" content="${esc(v.category)}"><meta property="og:title" content="${esc(v.title)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${origin}/assets/ptd-share-v3.png"><link rel="stylesheet" href="/assets/ptd-identity.css?v=3"><link rel="stylesheet" href="/assets/ptd-knowledge.css?v=1"><script defer src="/assets/ptd-public.js?v=3"></script><script defer src="/assets/ptd-history.js?v=1"></script><script defer src="/assets/ptd-video-player.js?v=1"></script></head><body class="ptd-editorial"><header class="ptd-sitebar"><a class="ptd-brand" href="/">PTD TODAY</a><a class="ptd-headlink" href="/">‹ Timeline</a></header><main class="ptd-inline-reader"><h1>${esc(v.title)}</h1><p>${esc(v.channel)} · YouTube · ${esc(v.category)}</p><div data-ptd-video="${v.id}"></div><p><a id="ptdVideoWatch" hidden href="${v.url}" rel="noopener noreferrer" target="_blank">Watch on YouTube</a></p><button id="ptdVideoShare" class="ptd-btn">Share</button></main></body></html>`;}
export async function run(root=process.cwd()){
 if(!process.env.YOUTUBE_API_KEY?.trim())throw Error('YOUTUBE_API_KEY is missing; no video changes made.');
 const file=path.join(root,'data/ptd-videos.json');const d=JSON.parse(fs.readFileSync(file,'utf8'));
 if(d.version!==1||d.public_only!==true||!Array.isArray(d.items))throw Error('Unrecognized previous video feed. No update.');
 const prior=[...d.items.map(v=>v.id),...(d.recheck_ids||[])].filter(v=>valid.test(v));
 const found=await recentVideos(168,[...new Set(prior)].slice(0,100),{strict:true},168);const items=select(found);if(!items.length)throw Error('No eligible videos returned. Existing videos will expire rather than be republished without verification.');
 const folder=path.join(root,'media');fs.mkdirSync(folder,{recursive:true});for(const v of items)fs.writeFileSync(path.join(folder,v.id+'.html'),page(v));
 const keep=new Set(items.map(v=>v.id+'.html'));for(const name of fs.readdirSync(folder))if(/^[\w-]{11}\.html$/.test(name)&&!keep.has(name))fs.unlinkSync(path.join(folder,name));
 fs.writeFileSync(file,JSON.stringify({version:1,public_only:true,updated_at:new Date().toISOString(),items})+'\n');console.log('Published '+items.length+' eligible YouTube videos. No OpenAI calls.');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))run().catch(e=>{console.error(e.message);process.exitCode=1;});
