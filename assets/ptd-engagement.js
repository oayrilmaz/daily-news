/* Actions are mounted only on an open article, never on a headline or preview. */
(()=>{
'use strict';
const service='https://ptdtoday-article-engagement.ptdtoday.workers.dev';
const counted=new Set(),number=new Intl.NumberFormat();
function viewId(path){
  const news=/^\/ai-news\/([a-f0-9]{24})\.html$/.exec(path)||/^\/\?story=([a-f0-9]{24})$/.exec(path);
  if(news)return news[1];
  const video=/^\/media\/([\w-]{11})\.html$/.exec(path);
  return video?'video-'+video[1]:'';
}
// This is a page-open count, independent of personal activity history and YouTube.
function track(host,id,label){
  const page=host.closest('.ptd-inline-reader,main')||host;
  const url='https://ptdtoday-view-counter.ptdtoday.workers.dev/view/'+id;
  const key='ptd-open-v1:'+id;
  let visible=!window.IntersectionObserver,timer,done=false;
  const active=()=>!done&&!document.hidden&&host.isConnected&&visible;
  const observer=window.IntersectionObserver&&new IntersectionObserver(rows=>{
    visible=rows.at(-1).isIntersecting;check();
  });
  function stop(){
    done=true;clearTimeout(timer);observer?.disconnect();
    document.removeEventListener('visibilitychange',check);
  }
  function check(){clearTimeout(timer);if(active())timer=setTimeout(load,1300);}
  async function load(){
    if(!active())return;
    stop();
    let seen=counted.has(id);
    try{seen=seen||sessionStorage.getItem(key)==='1';}catch{}
    counted.add(id);
    try{sessionStorage.setItem(key,'1');}catch{}
    try{
      const r=await fetch(url,{method:seen?'GET':'POST',credentials:'omit',referrerPolicy:'no-referrer',
        redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8500)});
      const data=await r.json();
      if(!r.ok||!Number.isSafeInteger(data.views)||data.views<0)throw Error();
      label.textContent=number.format(data.views)+(data.views===1?' view':' views');
    }catch{label.textContent='Views unavailable';}
  }
  observer?.observe(page);document.addEventListener('visibilitychange',check);check();
  return stop;
}
function mount(host,path,title){
  const id=viewId(path);
  if(!host||!id||host.dataset.ptdMounted)return;
  host.dataset.ptdMounted='true';
  const conf=window.PTDDiscussionConfig||{},key='cosmos_life_token_v1';
  const enabled=conf.enabled===true&&conf.endpoint===service&&typeof conf.ready==='function';
const el=(tag,cls,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!=null)n.textContent=txt;return n};
const icon=(type)=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');const p=document.createElementNS(svg.namespaceURI,'path');p.setAttribute('d',({view:'M2 12S6 4.5 12 4.5 22 12 22 12 18 19.5 12 19.5 2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',like:'M20.8 4.6a5.5 5.5 0 0 0-7.8 0l-1 1-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8Z',comment:'M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-4-.9L3 21l1.9-5.5A8.5 8.5 0 1 1 21 11.5Z',share:'M12 16V3m-5 5 5-5 5 5M5 12H3v9h18v-9h-2'})[type]);svg.append(p);return svg};
function button(type,label){const b=el('button');b.type='button';const span=el('span','',label);b.append(icon(type),span);return [b,span]}
const row=el('div','ptd-action-row'),[like,likeText]=button('like','Like'),[comment,commentText]=button('comment','Comment'),[share]=button('share','Share');
const view=el('span','ptd-views'),labelViews=el('span','','Views');
view.title='PTD Today page views. Repeat opens in the same tab are counted once.';
view.append(icon('view'),labelViews);
like.setAttribute('aria-pressed','false');
comment.setAttribute('aria-controls','discussion');
row.append(like,comment,view,share);
const section=el('section','ptd-discussion');section.id='discussion';section.append(el('h2','','Discussion'));const status=el('p','ptd-status-line');status.setAttribute('role','status');const list=el('div');const form=el('form');form.hidden=true;const label=el('label','','Add a public comment');label.htmlFor='ptdComment';const field=el('textarea');field.id='ptdComment';field.maxLength=500;field.required=true;field.placeholder='Share your perspective…';const note=el('p','ptd-note','Comments are reviewed before publication. Do not include private information or links.');const submit=el('button','ptd-btn primary','Send for review');submit.type='submit';const policy=el('a','','Discussion policy');policy.href='/discussion-policy.html';note.append(document.createTextNode(' '),policy);form.append(label,field,note,submit);const signin=el('a','ptd-text-button','Sign in to participate');signin.href='/cosmos-next.html?ptd=signin&return='+encodeURIComponent(path+'#discussion');signin.hidden=true;section.append(status,signin,form,list);
const token=()=>{try{return localStorage.getItem(key)||''}catch{return ''}};

const notice=el('p','ptd-action-status');
notice.setAttribute('role','status');
const retry=action('Try again',()=>refresh());
const count=el('span','ptd-remaining','0 / 500');
field.oninput=()=>count.textContent=field.value.length+' / 500';
form.insertBefore(count,note);
const close=action('Close discussion',()=>{expand(false);comment.focus();});
section.append(close);host.append(row,notice,retry,section);
retry.hidden=true;
const stop=track(host,id,labelViews);
let state=null,busy=false,seq=0,canComment=false,disposed=false,account='';
function message(s){status.textContent=s;}
function controls(){
  like.disabled=!enabled||busy||!state;
  comment.disabled=!enabled;
  submit.disabled=busy||!canComment;
}
function expand(open,focus=false){
  section.hidden=!open;
  comment.setAttribute('aria-expanded',String(open));
  if(open&&focus){
    section.scrollIntoView({block:'nearest'});
    if(!form.hidden)field.focus({preventScroll:true});
    else if(!signin.hidden)signin.focus({preventScroll:true});
  }
}
async function call(method='GET',data,publicOnly=false){
  const t=token();
  if(!enabled)throw Error('Discussion unavailable.');
  const ready=await conf.ready();
  if(disposed||token()!==t)throw Error('Account changed. Refresh the discussion.');
  canComment=ready.comments===true;
  const r=await fetch(service+'/v1/article?path='+encodeURIComponent(path),{
    method,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',
    headers:{...(t&&!publicOnly?{Authorization:'Bearer '+t}:{}),...(data?{'Content-Type':'application/json'}:{})},
    ...(data?{body:JSON.stringify(data)}:{}),signal:AbortSignal.timeout(16000)
  });
  const x=await r.json().catch(()=>({}));
  if(t!==token())throw Error('Account changed. Refresh the discussion.');
  if(!r.ok||!Array.isArray(x.comments)){
    const err=Error(x.error||'Discussion unavailable. Please try again.');
    err.status=r.status;throw err;
  }
  return x;
}
function action(label,fn){
  const b=el('button','ptd-text-button',label);b.type='button';b.onclick=fn;return b;
}
function render(x){
  state=x;
  likeText.textContent=(x.liked?'Liked':'Like')+' '+number.format(x.likes);
  like.setAttribute('aria-pressed',String(x.liked===true));
  like.title=x.liked?'Remove your like':'Like this story';
  commentText.textContent='Comment '+number.format(x.comment_count);
  form.hidden=!x.signed_in||!canComment;signin.hidden=x.signed_in;
  message(!canComment?'New comments are paused.':x.signed_in?'Signed in as @'+x.username:'Sign in to like or comment.');
  list.replaceChildren();
  for(const c of x.comments||[]){const d=el('article','ptd-comment'),m=el('div','ptd-comment-meta');m.append(el('strong','','@'+c.username),document.createTextNode(' · '+new Date(c.created_at).toLocaleString()+(c.status==='pending'?' · Awaiting review':'')));d.append(m,el('p','',c.body));
  if(c.mine)d.append(action('Delete',()=>{if(confirm('Delete your comment?'))mutate({action:'delete',id:c.id})}));
  else if(x.signed_in&&c.status==='approved')d.append(action('Report',()=>{if(confirm('Report this comment for review?'))mutate({action:'report',id:c.id})}));
  if(x.moderator&&c.reported>0&&c.status==='approved')d.append(action('Dismiss '+c.reported+' report(s)',()=>mutate({action:'dismiss_reports',id:c.id})));
  if(x.moderator&&c.status==='pending'){d.append(action('Approve',()=>mutate({action:'moderate',id:c.id,decision:'approved'})),action('Reject',()=>mutate({action:'moderate',id:c.id,decision:'rejected'})));}else if(x.moderator&&c.status==='approved')d.append(action('Hide',()=>mutate({action:'moderate',id:c.id,decision:'rejected'})));
  list.append(d);}if(x.moderator){const a=el('a','ptd-text-button','Open moderation queue');a.href='/discussion-admin.html';
  list.prepend(a);}if(!x.comments?.length)list.append(el('p','ptd-note','No published comments yet.'));
  if(x.more)list.append(el('p','ptd-note','Showing the most recent comments.'));}

async function refresh(){
  if(!enabled||disposed)return;
  const n=++seq;
  if(account!==token()){field.value='';field.oninput();}
  account=token();state=null;busy=false;controls();retry.hidden=true;notice.textContent='';
  likeText.textContent='Like';commentText.textContent='Comment';
  like.setAttribute('aria-pressed','false');
  form.hidden=true;signin.hidden=true;list.replaceChildren();message('Loading discussion…');
  try{const x=await call();if(n===seq)render(x);}
  catch(e){if(n===seq){
    // The verified service may still serve public counts when account lookup fails.
    // Never resend a mutation, expose pending items or reuse data from an old account.
    if(account&&[401,403,503].includes(e.status)){
      try{
        const x=await call('GET',undefined,true);
        if(n!==seq)return;
        if(x.signed_in===false&&x.comments.every(c=>c.status==='approved')){
          render(x);
          notice.textContent=e.message+' Showing public comments only.';
          retry.hidden=false;return;
        }
      }catch{/* retain the original error */}
    }
    if(n===seq){
      notice.textContent=e.message;message('');retry.hidden=false;signin.hidden=false;
      if(/sign in|account/i.test(e.message))expand(true);
    }
  }}finally{controls();}
}
async function mutate(data){
  if(busy||!enabled||disposed)return;
  if(token()!==account)return refresh();
  if(!state?.signed_in){expand(true,true);return;}
  busy=true;controls();notice.textContent='';
  const n=++seq;
  try{
    const x=await call('POST',data);
    if(n!==seq)return;
    render(x);
    if(data.action==='like'&&data.liked&&x.liked)void window.PTDHistory?.record('like',path,title);
    if(data.action==='comment'){
      field.value='';field.oninput();message('Comment submitted for review.');
      void window.PTDHistory?.record('comment',path,title);
    }
    if(data.action==='report')message('Report submitted.');
  }catch(e){if(n===seq){notice.textContent=e.message;retry.hidden=false;}}
  finally{if(n===seq){busy=false;controls();}}
}
like.onclick=()=>mutate({action:'like',liked:!state?.liked});
comment.onclick=()=>expand(section.hidden,true);
share.onclick=()=>{
  const url='https://ptdtoday.com'+path;
  if(window.PTDPublic?.share)window.PTDPublic.share(title,url);
  else if(navigator.share)navigator.share({title,url}).catch(()=>{});
  else prompt('Copy article link',url);
};
form.onsubmit=e=>{e.preventDefault();const body=field.value.trim();if(body)mutate({action:'comment',body});else field.focus();};
const restore=e=>{if(e.persisted&&host.isConnected)refresh();};
const changed=e=>{if(host.isConnected&&(e.key===key||e.key==null))refresh();};
expand(location.hash==='#discussion');
if(!enabled){controls();notice.textContent='Discussion unavailable. Reload to try again.';}
else{
  void refresh();
  window.addEventListener('pageshow',restore);
  window.addEventListener('storage',changed);
  window.addEventListener('ptd-account-changed',changed);
}
function destroy(){
  ++seq;disposed=true;stop();
  window.removeEventListener('pageshow',restore);
  window.removeEventListener('storage',changed);
  window.removeEventListener('ptd-account-changed',changed);
}
return {refresh,destroy};
}
window.PTDEngagement={mount,viewId};
const meta=document.querySelector('meta[name="ptd-article-id"]');
if(meta&&meta.content===location.pathname)mount(document.querySelector('[data-ptd-discussion]'),meta.content,document.querySelector('h1')?.textContent||document.title);
})();
