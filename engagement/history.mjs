// Private, account-scoped activity. Never store tokens, IP addresses, or raw answers.
export const kinds=['article','video','question','search','like','comment','share','discovery'];
const story=/^\/ai-news\/[a-f0-9]{24}\.html$/;
const video=/^\/media\/[A-Za-z0-9_-]{11}\.html$/;
const cosmos=/^[A-Za-z0-9_-]{1,160}$/;
const clean=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
const q=(db,sql,...a)=>db.prepare(sql).bind(...a);
const digest=async s=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,'0')).join('');
function error(status,message){return {status,data:{error:message}};}
const ok=data=>({status:200,data});
export async function history(db,actor,method,url,data,now=new Date()){
 const id=actor.id;
 if(method==='GET'){
   if(url.searchParams.get('settings')==='1'){const p=await q(db,'SELECT enabled FROM history_settings WHERE actor=?',id).all();return ok({enabled:p.results[0]?.enabled===1});}
   const cursor=url.searchParams.get('before')||'9999-12-31T23:59:59.999Z';
   const afterId=url.searchParams.get('before_id')||'~';
   if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(cursor)||!/^(?:[a-f0-9]{64}|~)$/.test(afterId))return error(400,'Invalid history cursor.');
   const search=clean(url.searchParams.get('q'),500);
   const [pref,rows]=await db.batch([q(db,'SELECT enabled FROM history_settings WHERE actor=?',id),q(db,"SELECT id,kind,ref,title,created_at,category,countries FROM history_entries WHERE actor=? AND (created_at<? OR (created_at=? AND id<?)) AND (?='' OR instr(lower(title||' '||category||' '||kind),lower(?))>0) ORDER BY created_at DESC,id DESC LIMIT 101",id,cursor,cursor,afterId,search,search)]);
   const items=rows.results.slice(0,100).map(x=>({...x,countries:JSON.parse(x.countries)}));
   return ok({enabled:pref.results[0]?.enabled===1,items,more:rows.results.length>100});
 }
 if(method!=='POST')return error(405,'Method not allowed.');
 if(data.action==='settings'&&typeof data.enabled==='boolean'){
   await q(db,'INSERT INTO history_settings(actor,enabled) VALUES(?,?) ON CONFLICT(actor) DO UPDATE SET enabled=excluded.enabled',id,data.enabled?1:0).run();return ok({enabled:data.enabled});
 }
 if(data.action==='clear'){
   await db.batch([q(db,'INSERT INTO history_settings(actor,enabled) VALUES(?,0) ON CONFLICT(actor) DO UPDATE SET enabled=0',id),q(db,'DELETE FROM history_entries WHERE actor=?',id)]);return ok({cleared:true,enabled:false});
 }
 if(data.action==='delete'&&/^[a-f0-9]{64}$/.test(data.id||'')){
   await q(db,'DELETE FROM history_entries WHERE actor=? AND id=?',id,data.id).run();return ok({deleted:true});
 }
 if(data.action!=='record'||!kinds.includes(data.kind))return error(400,'Invalid history action.');
 const kind=data.kind,ref=clean(data.ref,240),title=clean(data.title,500),category=clean(data.category,80);
 if(!title||/[\x00-\x1f\x7f]/.test(title)||!((kind==='search'&&!ref)||(['question','discovery'].includes(kind)&&cosmos.test(ref))||(kind==='video'&&video.test(ref))||(['article','like','comment','share'].includes(kind)&&(story.test(ref)||(kind==='share'&&video.test(ref))))))return error(400,'Invalid activity.');
 const countries=Array.isArray(data.countries)?[...new Set(data.countries.filter(c=>typeof c==='string'&&/^[A-Z]{2}$/.test(c)))].slice(0,12):[];
 const stamp=now.toISOString(),key=await digest(kind+'\n'+(ref||title)+'\n'+stamp.slice(0,10));
 // Rate and opt-in enforced on the server. Repeated openings are one event per UTC day.
 const rate=await q(db,'INSERT INTO history_rate(actor,hour,n) SELECT ?,?,1 WHERE EXISTS(SELECT 1 FROM history_settings WHERE actor=? AND enabled=1) ON CONFLICT(actor,hour) DO UPDATE SET n=n+1 WHERE n<240',id,stamp.slice(0,13),id).run();
 if(!rate.meta?.changes)return ok({recorded:false});
 const r=await q(db,'INSERT OR IGNORE INTO history_entries(actor,id,kind,ref,title,created_at,category,countries) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM history_settings WHERE actor=? AND enabled=1)',id,key,kind,ref,title,stamp,category,JSON.stringify(countries),id).run();
 return ok({recorded:!!r.meta?.changes});
}
