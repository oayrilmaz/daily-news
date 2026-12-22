/* Reflect the existing COSMOS session on the public PTD Today timeline.
   No private content, payment calls, camera access or credential migration. */
(()=>{'use strict';
 const link=document.getElementById('ptdAccountLink');if(!link)return;
 const API='https://ptdtoday-cosmos-life.ptdtoday.workers.dev';
 const TOKEN_KEY='cosmos_life_token_v1',RENEW_KEY='cosmos_life_last_renew_v21';
 let generation=0;
 function set(label,mode){link.textContent=label;link.href='/cosmos-next.html?ptd='+mode;link.setAttribute('aria-label',mode==='account'?'Open COSMOS account':label);}
 async function refresh(){
   const seq=++generation;
   let token;try{token=localStorage.getItem(TOKEN_KEY);}catch{return;}
   if(!token){set('Sign in','signin');return;}
   set('Account','account');
   try{
     const r=await fetch(API+'/api/me',{headers:{Authorization:'Bearer '+token},credentials:'omit',cache:'no-store',redirect:'error'});
     if(seq!==generation||localStorage.getItem(TOKEN_KEY)!==token)return;
     if(r.status===401||r.status===403){localStorage.removeItem(TOKEN_KEY);localStorage.removeItem(RENEW_KEY);dispatchEvent(new Event("ptd-account-changed"));set('Sign in','signin');return;}
     if(!r.ok)return;
     const user=await r.json();
     if(seq!==generation||localStorage.getItem(TOKEN_KEY)!==token)return;
     if(typeof user.username==='string'&&/^[a-z][a-z0-9_]{2,19}$/i.test(user.username))set('@'+user.username,'account');
     else set('Complete sign-in','signin');
   }catch{/* A temporary service failure must not sign the user out. */}
 }
 window.addEventListener('pageshow',refresh);
 window.addEventListener('storage',e=>{if(e.key===TOKEN_KEY||e.key===null)refresh();});
 refresh();
})();
