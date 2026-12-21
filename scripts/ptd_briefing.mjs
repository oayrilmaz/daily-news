// Dated PTD Today desk editions are separate from the automated publication feed.
// Only the exact reviewed file and exact records may be distributed in this edition.
import {createHash} from 'node:crypto';
import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {outsideCredit} from './ptd_original.mjs';
import '../assets/ptd-catalog.js';
const digest='784e06186c213fe93fac03dc1fbe8e25c2f0f3b91d62798f5799173f3d8e73ea';
const approved=new Set();
export function readBriefing(root){
  const path=join(root,'data/ptd-world-briefs.json');
  if(!existsSync(path))return [];
  const raw=readFileSync(path,'utf8').replace(/\r\n/g,'\n');
  if(createHash('sha256').update(raw).digest('hex')!==digest)
    throw Error('Briefing differs from reviewed copy.');
  const issue=JSON.parse(raw);
  const ids=new Set();
  const {byCode,subjects}=globalThis.PTDCatalog;
  for(const x of issue.items) {
    if(x.type!=='world_brief'||x.publisher!=='PTD Today'||x.visibility!=='public'||
       x.edition!==issue.edition||x.as_of!==issue.as_of||!Number.isFinite(Date.parse(x.as_of))||
       x.event_date>x.as_of.slice(0,10)||x.paragraphs[0].text!==x.summary||
       !subjects.includes(x.category)||!x.countries.every(c=>byCode.has(c))||
       !/^[a-f0-9]{24}$/.test(x.id)||x.share!=='/ai-news/'+x.id+'.html'||ids.has(x.id)||
       'sources' in x||'evidence' in x||'url' in x||
       outsideCredit([x.title,x.place,x.category,...x.paragraphs.map(p=>p.text)]))
      throw Error('Invalid desk briefing.');
    ids.add(x.id);
  }
  for(const x of issue.items)approved.add(JSON.stringify(x));
  return issue.items;
}
export function reviewedBrief(v){return v?.type==='world_brief'&&approved.has(JSON.stringify(v));}
