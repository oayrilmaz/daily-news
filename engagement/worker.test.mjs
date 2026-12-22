import {test} from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {readFileSync} from 'node:fs';import worker from './worker.mjs';
const article='/ai-news/'+'a'.repeat(24)+'.html',origin='https://ptdtoday.com',api='https://ptdtoday-article-engagement.ptdtoday.workers.dev/v1/article?path=';
function database(){const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON;'+readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));const db={prepare(s){return {bind(...a){return {async run(){return {meta:{changes:Number(sql.prepare(s).run(...a).changes)}}},async all(){return {results:sql.prepare(s).all(...a)}}}}}},async batch(xs){return Promise.all(xs.map(x=>x.all()))}};return {db,sql};}
test('server-side identity, shared likes, private pending comments, moderation, reporting and deletion',async t=>{const {db,sql}=database();t.after(()=>sql.close());const env={DB:db,COSMOS_AUTH:{fetch:(...a)=>fetch(...a)},MODERATOR_USER_IDS:'admin-id'};const old=globalThis.fetch;t.after(()=>globalThis.fetch=old);globalThis.fetch=async(url,opts)=>{if(url.includes('/api/me')){const users={'Bearer token-alice-123':{id:'alice-id',username:'alice'},'Bearer token-bobby-123':{id:'bobby-id',username:'bobby'},'Bearer token-admin-123':{id:'admin-id',username:'moderator'}};const u=users[opts.headers.Authorization];return u?Response.json(u):Response.json({}, {status:401});}if(url===origin+article)return new Response('<html><head><meta name="ptd-article-id" content="'+article+'"></head></html>',{headers:{'content-type':'text/html'}});return new Response('not found',{status:404});};
 async function req(token,data,path=article,o=origin){const r=await worker.fetch(new Request(api+encodeURIComponent(path),{method:data?'POST':'GET',headers:{Origin:o,...(token?{Authorization:'Bearer '+token}:{}),...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})}),env);return {status:r.status,...await r.json()};}
 const alice='token-alice-123',bob='token-bobby-123',admin='token-admin-123';assert.equal((await req(null,{action:'like',liked:true})).status,401);assert.equal((await req(alice,{action:'like',liked:true},article,'https://evil.example')).status,403);assert.equal((await req('token-fake-123',{action:'like',liked:true})).status,401);assert.equal((await req(alice,{action:'like',liked:true},'/articles/absent.html')).status,404);
 assert.equal((await req(alice,{action:'like',liked:true})).likes,1);assert.equal((await req(alice,{action:'like',liked:true})).likes,1);assert.equal((await req(bob)).likes,1);assert.equal((await req(bob)).liked,false);assert.equal((await req(alice,{action:'like',liked:false})).likes,0);
 let x=await req(alice,{action:'comment',body:'A useful article. <script>alert(1)</script>',username:'forged'});assert.equal(x.comments[0].username,'alice');assert.equal(x.comments[0].status,'pending');assert.equal(x.comment_count,0);const id=x.comments[0].id;assert.equal((await req(null)).comments.length,0);assert.equal((await req(bob)).comments.length,0);assert.equal((await req(bob,{action:'moderate',id,decision:'approved'})).status,403);assert.equal((await req(admin)).comments[0].id,id);assert.equal((await req(admin,{action:'moderate',id,decision:'approved'})).comment_count,1);assert.equal((await req(null)).comments[0].body,'A useful article. <script>alert(1)</script>');assert.equal((await req(bob,{action:'report',id})).status,200);assert.equal((await req(bob,{action:'delete',id})).status,404);assert.equal((await req(alice,{action:'delete',id})).comment_count,0);assert.equal((await req(alice,{action:'comment',body:'Visit https://evil.example'})).status,400);assert.equal((await req(alice,{action:'comment',body:'x'.repeat(501)})).status,400);
 // Rate budget survives deleting comments, and actor IDs/tokens never appear in public responses.
 for(let i=0;i<2;i++){x=await req(alice,{action:'comment',body:'Another comment '+i});assert.equal(x.status,200);await req(alice,{action:'delete',id:x.comments[0].id});}assert.equal((await req(alice,{action:'comment',body:'Over the hourly limit'})).status,429);assert(!JSON.stringify(await req(null)).includes('alice-id'));assert(!JSON.stringify(await req(null)).includes(alice));});

test('history readiness requires activation, correct origin and schema, without reading identities',async t=>{
 const {db,sql}=database();t.after(()=>sql.close());
 const call=(env,o=origin,path='ready')=>worker.fetch(new Request('https://service.example/v1/'+path,{headers:{Origin:o}}),env);
 assert.equal((await call({db})).status,503);
 assert.equal((await call({DB:db},origin,'history')).status,503);
 const env={DB:db,HISTORY_ENABLED:'true'};
 assert.equal((await call(env,'https://other.example')).status,403);
 assert.deepEqual(await (await call(env)).json(),{service:'ptd-history-v1',ready:true});
 assert.equal((await call(env,origin,'history')).status,401);
 sql.exec('DROP TABLE history_entries');
 assert.equal((await call(env)).status,503);
});

import {bundle} from './dashboard.mjs';
test('dashboard release supports videos and validated archive IDs, with public readiness and gated comments',async t=>{
 const deployed=readFileSync(new URL('./dashboard.txt',import.meta.url),'utf8').replace(/\r\n/g,'\n');
 assert.equal(deployed,bundle());
 const {default:service}=await import('data:text/javascript;base64,'+Buffer.from(deployed).toString('base64'));
 const {db,sql}=database();t.after(()=>sql.close());
 const env={DB:db,COSMOS_AUTH:{fetch:(...a)=>fetch(...a)}}, base='https://service.example/v1/';
 const ready=()=>service.fetch(new Request(base+'discussion-ready',{headers:{Origin:origin}}),env);
 assert.deepEqual(await (await ready()).json(),{service:'ptd-discussion-v1',ready:true,comments:false});
 const archive=readFileSync(new URL('../data/ptd-editions-v1.json',import.meta.url),'utf8');
 const old='/?story='+JSON.parse(archive).items[0][0],video='/media/ab_C-012345.html';
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
   calls.push(url);
   if(url.endsWith('/api/me'))return Response.json({id:'reader-id',username:'reader'});
   assert.equal(opts.headers?.Authorization,undefined);
   if(url===origin+video)return new Response('<meta name="ptd-article-id" content="'+video+'"></head>',{headers:{'content-type':'text/html'}});
   if(url===origin+'/data/ptd-editions-v1.json')return new Response(archive);
   throw Error('Unexpected source');
 });
 async function send(path,data){
   return service.fetch(new Request(api+encodeURIComponent(path),{method:data?'POST':'GET',
     headers:{Origin:origin,...(data?{Authorization:'Bearer unit-test-only','Content-Type':'application/json'}:{})},
     body:data?JSON.stringify(data):undefined}),env);
 }
 assert.equal((await send(old,{action:'comment',body:'Waiting for review'})).status,503);
 assert.equal((await send('/?story=malformed',{action:'like',liked:true})).status,400);
 assert.equal((await send('/?story='+'0'.repeat(24),{action:'like',liked:true})).status,404);
 env.MODERATOR_USER_IDS='approved-moderator';
 assert.equal((await (await ready()).json()).comments,true);
 for(const path of [old,video]){
   assert.equal((await (await send(path,{action:'like',liked:true})).json()).liked,true);
   assert.equal((await (await send(path,{action:'comment',body:'Waiting for review'})).json()).comments[0].status,'pending');
   const publicData=await (await send(path)).json();
   assert.equal(publicData.likes,1);assert.equal(publicData.comment_count,0);
   assert.deepEqual(publicData.comments,[]);
 }
 assert.equal(calls.filter(u=>u.endsWith('ptd-editions-v1.json')).length,1);
 sql.exec('DROP TABLE article_reports');
 assert.equal((await ready()).status,503);
});

test('Only the bound identity service can verify a session. Fail closed without it.',async t=>{
  const {db,sql}=database();t.after(()=>sql.close());
  let calls=0,external=0;
  t.mock.method(globalThis,'fetch',async()=>{external++;throw Error('Unexpected network');});
  const env={DB:db,MODERATOR_USER_IDS:'account-A'};
  const session='Bearer test-session-123';
  const read=()=>worker.fetch(new Request(api+encodeURIComponent(article),{headers:{Origin:origin,Authorization:session}}),env);
  assert.equal((await read()).status,503);
  env.COSMOS_AUTH={async fetch(url,opts){
    calls++;
    assert.equal(url,'https://ptdtoday-cosmos-life.ptdtoday.workers.dev/api/me');
    assert.equal(opts.method,'GET');
    assert.equal(opts.redirect,'error');
    assert.deepEqual(opts.headers,{Authorization:session,Origin:origin});
    return Response.json({id:'account-A',username:'moderator'});
  }};
  const res=await read();
  assert.equal(res.status,200);
  assert.equal((await res.json()).moderator,true);
  assert.equal(calls,1);
  env.COSMOS_AUTH={async fetch(){return new Response(null,{status:401});}};
  assert.equal((await read()).status,401);
  assert.equal(external,0);
});
