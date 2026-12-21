/* Private history: no browser persistence, analytics, or anonymous tracking. */
(()=>{'use strict';
const KEY='cosmos_life_token_v1',endpoint='https://ptdtoday-article-engagement.ptdtoday.workers.dev/v1/history';
const token=()=>{try{return localStorage.getItem(KEY)||''}catch{return ''}};
// No account token or activity leaves the page until this dedicated service
// confirms that it is enabled and its database schema is available.
let available=false;
const ready=(async()=>{
  if(location.origin!=='https://ptdtoday.com')return false;
  try{
    const r=await fetch(new URL('/v1/ready',endpoint),{
      credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
      signal:AbortSignal.timeout(5000)
    });
    if(!r.ok)return false;
    const status=await r.json();
    available=status.service==='ptd-history-v1'&&status.ready===true;
    return available;
  }catch{return false;}
})();
async function request(data,params={}){
 if(!await ready)throw Error('Private timeline unavailable.');
 const t=token();if(!t)throw Error('Sign in to use your private timeline.');
 const u=new URL(endpoint);for(const [k,v] of Object.entries(params))u.searchParams.set(k,v);
 const r=await fetch(u,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+t,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{}),cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000)});
 if(t!==token())throw Error('Account changed.');
 const x=await r.json().catch(()=>({}));if(!r.ok)throw Error(x.error||'Private timeline unavailable.');return x;
}
let consentToken='',consent=false,checked=0,pending;
function reset(){consentToken='';consent=false;checked=0;pending=undefined;}
async function allowed(){if(!await ready)return false;const t=token();if(!t)return false;if(t===consentToken&&Date.now()-checked<60000)return consent;
 if(pending?.token===t)return pending.promise;
 const promise=request(null,{settings:1}).then(x=>{if(t!==token())return false;consentToken=t;consent=x.enabled===true;checked=Date.now();return consent;}).catch(()=>false);
 pending={token:t,promise};void promise.finally(()=>{if(pending?.promise===promise)pending=undefined;});return promise;
}
async function save(kind,ref,title,category='',countries=[]){const t=token();if(!t||!await allowed()||t!==token())return false;try{return (await request({action:'record',kind,ref,title,category,countries})).recorded===true;}catch{return false;}}
// An immediate switch to My Timeline waits for the click that led there.
let writing=Promise.resolve();
function record(...args){
 const account=token();
 if(!account)return Promise.resolve(false);
 const wait=writing.then(()=>account===token()?save(...args):false);
 writing=wait.catch(()=>false);
 return writing;
}
async function list(params){const account=token();await writing;if(account!==token())throw Error('Account changed.');const x=await request(null,params);consentToken=token();consent=x.enabled===true;checked=Date.now();return x;}
async function change(data){const account=token();await writing;if(account!==token())throw Error('Account changed.');const x=await request(data);reset();return x;}
async function answer(ref){if(!/^[A-Za-z0-9_-]{1,160}$/.test(ref))throw Error('Invalid discovery.');const t=token();if(!t)throw Error('Sign in.');const r=await fetch('https://ptdtoday-cosmos-life.ptdtoday.workers.dev/api/unified/ask/'+encodeURIComponent(ref),{headers:{Authorization:'Bearer '+t},credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok||t!==token())throw Error('This private discovery is no longer available.');const result=await r.json();if(t!==token())throw Error('Account changed.');return result;}
window.PTDHistory={record,list,change,answer,token,reset,ready,available:()=>available};
addEventListener('storage',e=>{if(e.key===KEY||e.key===null){reset();dispatchEvent(new Event('ptd-account-changed'));}});
addEventListener('pageshow',()=>reset());
function direct(){const meta=document.querySelector('meta[name="ptd-article-id"]');if(!meta||meta.content!==location.pathname)return;const path=meta.content,kind=path.startsWith('/ai-news/')?'article':path.startsWith('/media/')?'video':'';if(kind)void record(kind,path,document.querySelector('h1')?.textContent||document.title,document.querySelector('meta[name="ptd-topic"]')?.content||'');}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',direct,{once:true});else direct();
})();
