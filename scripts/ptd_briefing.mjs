// Dated PTD Today desk editions are separate from the automated publication feed.
// Only the exact reviewed files and records may be distributed under these dates.
import {createHash} from 'node:crypto';
import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {outsideCredit} from './ptd_original.mjs';
import '../assets/ptd-catalog.js';
import '../assets/ptd-world.js';
const {editions}=globalThis.PTDWorld;
const approved=new Set();
export function readBriefing(root){
  const path=file=>join(root,'data',file);
  if(!editions.some(e=>existsSync(path(e.file))))return [];
  const ids=new Set(),items=[];
  const {byCode,subjects}=globalThis.PTDCatalog;
  for(const entry of editions){
    const raw=readFileSync(path(entry.file),'utf8').replace(/\r\n/g,'\n');
    if(createHash('sha256').update(raw).digest('hex')!==entry.checksum)
      throw Error('Briefing differs from reviewed copy.');
    const issue=JSON.parse(raw);
    if(issue.public_only!==true||issue.version!==1||issue.edition!==entry.issue||
       issue.as_of!==entry.asOf||!Array.isArray(issue.items)||!issue.items.length)
      throw Error('Invalid desk edition.');
    for(const x of issue.items) {
      if(x.type!=='world_brief'||x.publisher!=='PTD Today'||x.visibility!=='public'||
         x.edition!==issue.edition||x.as_of!==issue.as_of||!Number.isFinite(Date.parse(x.as_of))||
         !/^\d{4}-\d\d-\d\d$/.test(x.event_date)||new Date(x.event_date).toISOString().slice(0,10)!==x.event_date||
         x.event_date>x.as_of.slice(0,10)||x.paragraphs[0].text!==x.summary||
         !subjects.includes(x.category)||!x.countries.every(c=>byCode.has(c))||
         !/^[a-f0-9]{24}$/.test(x.id)||x.share!=='/ai-news/'+x.id+'.html'||ids.has(x.id)||
         'sources' in x||'evidence' in x||'url' in x||
         outsideCredit([x.title,x.place,x.category,...x.paragraphs.map(p=>p.text)]))
        throw Error('Invalid desk briefing.');
      ids.add(x.id);
      items.push(x);
    }
  }
  for(const x of items)approved.add(JSON.stringify(x));
  return items;
}
export function reviewedBrief(v){return v?.type==='world_brief'&&approved.has(JSON.stringify(v));}
