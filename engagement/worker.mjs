import {history} from './history.mjs';
/* Separate PTD Today Worker. Existing COSMOS auth is validated server-side. */
const ORIGIN='https://ptdtoday.com', AUTH='https://ptdtoday-cosmos-life.ptdtoday.workers.dev/api/me';
const PATH=/^\/(?:ai-news\/[a-f0-9]{24}|articles\/[\w-]+|ai\/[\w-]+|media\/[\w-]+|q\/(?:trends\/)?[\w-]+)\.html$/;
const ARCHIVE=/^\/\?story=([a-f0-9]{24})$/;
const moderators=env=>String(env.MODERATOR_USER_IDS||'').split(',').map(s=>s.trim()).filter(Boolean);
let verifiedArchive=null;
async function checkArchive(id){
  if(!verifiedArchive){
    try{
      const response=await fetch(ORIGIN+'/data/ptd-editions-v1.json',{
        redirect:'error',signal:AbortSignal.timeout(9000)
      });
      if(!response.ok)throw Error();
      const raw=(await response.text()).replace(/\r\n/g,'\n').trimEnd()+'\n';
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));
      const hex=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
      if(hex!=='03e2cc002794651c3b3a2c0a6b17769afe4ba16672f54da041d98f5f83a0ca8b')throw Error();
      const index=JSON.parse(raw);
      if(!index.public_only||index.publisher!=='PTD Today'||index.version!==1)throw Error();
      verifiedArchive=new Set(index.items.map(row=>row[0]));
    }catch{throw new Http(503,'Earlier edition verification unavailable.');}
  }
  if(!verifiedArchive.has(id))throw new Http(404,'Earlier story unavailable.');
}
const USER=/^[a-z][a-z0-9_]{2,19}$/i;
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cors={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Max-Age':'600','Vary':'Origin','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
class Http extends Error{constructor(status,message){super(message);this.status=status;}}
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json; charset=utf-8'}});
const now=()=>new Date().toISOString();
const since=ms=>new Date(Date.now()-ms).toISOString();
async function actor(req,env,required){const auth=req.headers.get('Authorization');if(!auth){if(required)throw new Http(401,'Sign in to participate.');return null;}if(!/^Bearer [\x21-\x7e]{10,4096}$/.test(auth))throw new Http(401,'Sign in again.');let r;try{// Same-account routing is internal. Only the fixed account lookup receives a bearer.
  r=await env.COSMOS_AUTH.fetch(AUTH,{method:'GET',headers:{Authorization:auth,Origin:ORIGIN},redirect:'error',signal:AbortSignal.timeout(8000)});
}catch{throw new Http(503,'Account verification unavailable.');}if(r.status===401||r.status===403)throw new Http(401,'Session expired. Sign in again.');if(!r.ok)throw new Http(503,'Account verification unavailable.');const m=await r.json().catch(()=>null);if(!m||!['string','number'].includes(typeof m.id)||!String(m.id).trim()||String(m.id).length>160||!USER.test(m.username||''))throw new Http(403,'Complete your PTD Today account first.');const raw=String(m.id);const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('ptd-article-v1:'+raw));return {id:[...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join(''),username:m.username,moderator:moderators(env).includes(raw)};}
async function checkArticle(path){
  const old=ARCHIVE.exec(path);
  if(old)return checkArchive(old[1]);
  let r;try{r=await fetch(ORIGIN+path,{redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'text/html'}});}catch{throw new Http(503,'Article verification unavailable.');}if(!r.ok||!r.headers.get('content-type')?.includes('text/html'))throw new Http(404,'Article not available.');const reader=r.body?.getReader();if(!reader)throw new Http(404,'Article not available.');let text='',bytes=0;const decoder=new TextDecoder();try{while(bytes<65536){const {done,value}=await reader.read();if(done)break;bytes+=value.length;text+=decoder.decode(value,{stream:true});if(text.includes('</head>'))break;}}finally{await reader.cancel().catch(()=>{});}if(!text.includes('<meta name="ptd-article-id" content="'+path+'">'))throw new Http(404,'Discussion is not enabled for this article.');}
async function body(req){if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw new Http(415,'JSON required.');const stream=req.body?.getReader();if(!stream)throw new Http(400,'Missing request.');let n=0,parts=[];try{while(true){const {done,value}=await stream.read();if(done)break;n+=value.length;if(n>4096)throw new Http(413,'Request too large.');parts.push(value);}}finally{await stream.cancel().catch(()=>{});}try{const data=JSON.parse(await new Blob(parts).text());if(!data||Array.isArray(data)||typeof data!=='object')throw Error();return data;}catch{throw new Http(400,'Invalid request.');}}
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
async function snapshot(db,path,a){const me=a?.id||'',mod=a?.moderator?1:0;const [likes,mine,count,rows]=await db.batch([q(db,'SELECT COUNT(*) AS n FROM article_likes WHERE article=?',path),q(db,'SELECT 1 AS n FROM article_likes WHERE article=? AND actor=?',path,me),q(db,"SELECT COUNT(*) AS n FROM article_comments WHERE article=? AND status='approved'",path),q(db,"SELECT id,username,body,created_at,status,CASE WHEN actor=? THEN 1 ELSE 0 END AS mine, CASE WHEN ?=1 THEN (SELECT COUNT(*) FROM article_reports WHERE comment_id=article_comments.id) ELSE 0 END AS reported FROM article_comments WHERE article=? AND (status='approved' OR (status='pending' AND (actor=? OR ?=1))) ORDER BY created_at DESC,id DESC LIMIT 101",me,mod,path,me,mod)]);return {signed_in:!!a,username:a?.username||null,moderator:!!a?.moderator,likes:Number(likes.results[0].n),liked:mine.results.length>0,comment_count:Number(count.results[0].n),comments:rows.results.slice(0,100).map(c=>({...c,mine:!!c.mine})),more:rows.results.length>100};}
async function mutate(db,path,a,d){const stamp=now();const limits={like:120,comment:5,delete:30,report:10,moderate:100,dismiss_reports:100};if(!Object.hasOwn(limits,d.action))throw new Http(400,'Unknown action.');const rate=await q(db,'INSERT INTO article_rate(actor,action,hour,n) VALUES(?,?,?,1) ON CONFLICT(actor,action,hour) DO UPDATE SET n=n+1 WHERE n<?',a.id,d.action,stamp.slice(0,13),limits[d.action]).run();if(!rate.meta?.changes)throw new Http(429,'Action limit reached. Try again later.');if(d.action==='like'&&typeof d.liked==='boolean'){if(d.liked){await q(db,'INSERT OR IGNORE INTO article_likes(article,actor,created_at) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM article_likes WHERE actor=? AND created_at>=?)<120',path,a.id,stamp,a.id,since(3600000)).run();}else await q(db,'DELETE FROM article_likes WHERE article=? AND actor=?',path,a.id).run();return;}
if(d.action==='comment'){const text=typeof d.body==='string'?d.body.trim():'';if(!text||[...text].length>500||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(text)||/https?:|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(text))throw new Http(400,'Use 1–500 characters of plain text, without links or email addresses.');const r=await q(db,"INSERT INTO article_comments(id,article,actor,username,body,created_at,status) SELECT ?,?,?,?,?,?,'pending' WHERE (SELECT COUNT(*) FROM article_comments WHERE actor=? AND created_at>=?)<5",crypto.randomUUID(),path,a.id,a.username,text,stamp,a.id,since(3600000)).run();if(!r.meta?.changes)throw new Http(429,'Comment limit reached. Try again later.');return;}
if(typeof d.id!=='string'||!ID.test(d.id))throw new Http(400,'Invalid comment.');if(d.action==='delete'){const r=await q(db,'DELETE FROM article_comments WHERE id=? AND article=? AND actor=?',d.id,path,a.id).run();if(!r.meta?.changes)throw new Http(404,'Comment not found.');return;}
if(d.action==='report'){const r=await q(db,"INSERT OR IGNORE INTO article_reports(comment_id,actor,created_at) SELECT id,?,? FROM article_comments WHERE id=? AND article=? AND status='approved' AND actor<>? AND (SELECT COUNT(*) FROM article_reports WHERE actor=? AND created_at>=?)<10",a.id,stamp,d.id,path,a.id,a.id,since(3600000)).run();if(!r.meta?.changes)throw new Http(400,'Already reported, unavailable, or report limit reached.');return;}
if(d.action==='dismiss_reports'&&a.moderator){await q(db,'DELETE FROM article_reports WHERE comment_id IN (SELECT id FROM article_comments WHERE id=? AND article=?)',d.id,path).run();return;}
if(d.action==='moderate'&&a.moderator&&['approved','rejected'].includes(d.decision)){const r=await q(db,'UPDATE article_comments SET status=? WHERE id=? AND article=?',d.decision,d.id,path).run();if(!r.meta?.changes)throw new Http(404,'Comment not found.');return;}
throw new Http(403,'Action not allowed.');}
export default {async fetch(req,env){try{const url=new URL(req.url);if(!['/v1/article','/v1/moderation','/v1/history','/v1/ready','/v1/discussion-ready'].includes(url.pathname))return json({error:'Not found.'},404);if(req.headers.get('Origin')!==ORIGIN)return json({error:'Origin not allowed.'},403);if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});if(!['GET','POST'].includes(req.method))throw new Http(405,'Method not allowed.');
if(url.pathname==='/v1/discussion-ready'){
  if(req.method!=='GET')throw new Http(405,'Method not allowed.');
  if(!env.DB)throw new Http(503,'Discussion unavailable.');
  await q(env.DB,`SELECT l.article,l.actor,c.id,c.body,c.status,c.username,c.created_at,r.comment_id,t.action,t.hour,t.n
    FROM article_likes l JOIN article_comments c ON c.article=l.article
    JOIN article_reports r ON r.comment_id=c.id JOIN article_rate t ON t.actor=l.actor LIMIT 0`).all();
  return json({service:'ptd-discussion-v1',ready:true,comments:moderators(env).length>0});
}
if(url.pathname==='/v1/ready'){
  if(req.method!=='GET')return json({error:'Method not allowed.'},405);
  if(!env.DB||env.HISTORY_ENABLED!=='true')return json({ready:false},503);
  await q(env.DB,'SELECT s.enabled, e.actor, e.id, e.kind, e.ref, e.title, e.created_at, e.category, e.countries, r.hour, r.n FROM history_settings s JOIN history_entries e ON e.actor=s.actor JOIN history_rate r ON r.actor=s.actor LIMIT 0').all();
  return json({service:'ptd-history-v1',ready:true});
}
if(url.pathname==='/v1/history'){
if(env.HISTORY_ENABLED!=='true')return json({error:'History is paused.'},503);if(!env.DB)throw new Http(503,'History not configured.');const a=await actor(req,env,true);const result=await history(env.DB,a,req.method,url,req.method==='POST'?await body(req):null);return json(result.data,result.status);}if(url.pathname==='/v1/moderation'){if(req.method!=='GET')throw new Http(405,'Method not allowed.');if(!env.DB)throw new Http(503,'Discussion not configured.');const a=await actor(req,env,true);if(!a.moderator)throw new Http(403,'Moderator access required.');const r=await q(env.DB,"SELECT id,article,username,body,created_at,status,(SELECT COUNT(*) FROM article_reports WHERE comment_id=article_comments.id) AS reported FROM article_comments WHERE status='pending' OR (status='approved' AND EXISTS(SELECT 1 FROM article_reports WHERE comment_id=article_comments.id)) ORDER BY created_at ASC LIMIT 100").all();return json({items:r.results});}const path=url.searchParams.get('path')||'';if(path.length>240||(!PATH.test(path)&&!ARCHIVE.test(path)))throw new Http(400,'Invalid article.');if(!env.DB)throw new Http(503,'Discussion not configured.');const a=await actor(req,env,req.method==='POST');if(req.method==='POST'){
  const d=await body(req);
  if(d.action==='comment'&&!moderators(env).length)throw new Http(503,'Submissions are paused until moderation is available.');
  // Only a public page can receive new activity. Removal and moderation
  // of existing rows also work after the original has been retired.
  if(d.action==='comment'||(d.action==='like'&&d.liked===true))await checkArticle(path);
  await mutate(env.DB,path,a,d);
}
return json(await snapshot(env.DB,path,a));}catch(e){return json({error:e instanceof Http?e.message:'Discussion temporarily unavailable.'},e instanceof Http?e.status:503);}}};
