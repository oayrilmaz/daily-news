/* Shared public sharing and identity. No account, payment or private APIs. */
(()=>{'use strict';
const origin='https://ptdtoday.com';
const star='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true"><g stroke="#FF6B00" stroke-width="6"><path d="M50 8 V92"/><path d="M50 8 V92" transform="rotate(60 50 50)"/><path d="M50 8 V92" transform="rotate(120 50 50)"/></g></svg>';
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};
const external=value=>{try{const u=new URL(value,location.origin);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u:null}catch{return null}};
function permalink(){const raw=document.querySelector('link[rel="canonical"]')?.href||document.querySelector('meta[property="og:url"]')?.content||location.href;const u=external(raw);if(u&&(u.hostname==='ptdtoday.com'||u.origin===location.origin))return origin+u.pathname+u.search+u.hash;return origin+location.pathname+location.search;}
function shareTitle(){return document.querySelector('meta[property="og:title"]')?.content||document.querySelector('main h1, article h1, h1:not(.brand)')?.textContent||document.title;}
function shareDialog(title=shareTitle(),url=permalink()){
 const dest=external(url);if(!dest||dest.hostname!=='ptdtoday.com')return;
 let dialog=document.getElementById('ptdShareDialog');if(dialog)dialog.remove();
 dialog=el('dialog','ptd-share-dialog');dialog.id='ptdShareDialog';dialog.setAttribute('aria-labelledby','ptd-share-heading');
 const inner=el('div','ptd-dialog-inner'),top=el('div','ptd-dialog-top'),h=el('h2','', 'Share');h.id='ptd-share-heading';
 const close=el('button','ptd-close','×');close.type='button';close.setAttribute('aria-label','Close');close.onclick=()=>dialog.close();top.append(h,close);
 const heading=el('p','ptd-share-title',title);const input=el('input');input.value=dest.href;input.readOnly=true;input.setAttribute('aria-label','Article link');const buttons=el('div','ptd-share-actions'),status=el('p','ptd-status');status.setAttribute('role','status');
 function action(label,fn,primary=false){const b=el('button','ptd-btn'+(primary?' primary':''),label);b.type='button';b.onclick=fn;buttons.append(b);}
 function link(label,address){const a=el('a','ptd-btn',label);a.href=address;a.target='_blank';a.rel='noopener noreferrer';buttons.append(a);}
 async function copy(){try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(dest.href);}else{input.select();if(!document.execCommand('copy'))throw Error();}status.textContent='Link copied.';return true;}catch{input.focus();input.select();status.textContent='Select and copy the link above.';return false;}}
 action('Copy link',copy,true);
 if(navigator.share)action('Share with…',async()=>{try{await navigator.share({title,url:dest.href});}catch(e){if(e.name!=='AbortError')status.textContent='Device sharing unavailable. Use Copy link.';}});
 link('LinkedIn','https://www.linkedin.com/sharing/share-offsite/?url='+encodeURIComponent(dest.href));
 link('X','https://twitter.com/intent/tweet?text='+encodeURIComponent(title)+'&url='+encodeURIComponent(dest.href));
 link('WhatsApp','https://wa.me/?text='+encodeURIComponent(title+' '+dest.href));
 const mail=el('a','ptd-btn','Email');mail.href='mailto:?subject='+encodeURIComponent(title)+'&body='+encodeURIComponent(dest.href);buttons.append(mail);
 action('PASSKOD',async()=>{const ok=await copy();if(ok){status.textContent='Link copied. Open PASSKOD and paste it into a moment.';const a=el('a','ptd-btn','Open PASSKOD ↗');a.href='https://passkod.com/';a.target='_blank';a.rel='noopener';status.append(document.createElement('br'),a);}});
 inner.append(top,heading,input,buttons,status);dialog.append(inner);document.body.append(dialog);dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});dialog.addEventListener('close',()=>dialog.remove());dialog.showModal();
}
function header(){const bar=el('div','ptd-sitebar'),group=el('div','ptd-brand-group'),brand=el('a','ptd-brand','PTD TODAY');brand.href='/';brand.insertAdjacentHTML('beforeend',star);group.append(brand,el('span','ptd-company','A PASSKOD, LLC platform'));const back=el('a','ptd-headlink','‹ Timeline');back.href='/';bar.append(group,back);return bar;}
function footer(){const f=el('div','ptd-footer');f.append(document.createTextNode('PTD Today · A PASSKOD, LLC platform  '));const a=el('a','','PASSKOD');a.href='https://passkod.com/';f.append(a);return f;}
function initLegacy(){const type=document.documentElement.dataset.ptdSurface;if(!type)return;
 if(type==='app'){
  // Add a safe exit from the existing sign-in surface, without changing authentication.
  const card=document.querySelector('.auth-card');
  if(card){const link=el('a','ptd-auth-back','‹ PTD Today timeline');link.href='/';card.append(link);}return;
 }
 if(!document.querySelector('.ptd-sitebar'))document.body.prepend(header());
 if(type==='reading'){
  // Re-use existing share actions, avoiding duplicate buttons or changing source links.
  const selectors='button[id*="share" i],button[data-action="share"],button[onclick*="share" i],a[id*="share" i]';
  document.addEventListener('click',e=>{const b=e.target.closest(selectors);if(!b)return;const label=(b.textContent||b.getAttribute('aria-label')||'').trim();if(!/^share(?: this| article| video| story| question| link)?(?:\s*[↗→])?$/i.test(label))return;e.preventDefault();e.stopImmediatePropagation();shareDialog();},true);
  const h=[...document.querySelectorAll('h1')].find(n=>!n.classList.contains('brand')&&!n.closest('header')&&!n.closest('.mast'))||document.querySelector('main h1,article h1');
  if(h){const b=el('button','ptd-btn ptd-article-share','Share article');b.type='button';b.onclick=()=>shareDialog();h.insertAdjacentElement('afterend',b);
    for(const old of document.querySelectorAll(selectors)){if(/^Share(?: this| article| video| story| question| link)?$/i.test(old.textContent.trim()))old.classList.add('ptd-old-share');}
    if(location.pathname.startsWith('/s/'))fetch('/data/ptd-news-links.json',{credentials:'omit',cache:'no-cache'}).then(r=>r.ok?r.json():{}).then(map=>{const current=location.pathname.replace(/index\.html$/,'');const item=Object.values(map).find(x=>x.share===current);if(item){const bits=[item.publisher,item.category,item.published&&new Date(item.published).toLocaleString()].filter(Boolean);if(bits.length)h.insertAdjacentElement('beforebegin',el('p','ptd-source-meta',bits.join(' · ')));}}).catch(()=>{});
    for(const old of document.querySelectorAll('a[href="/"]')){if(/back to ptd today/i.test(old.textContent))old.classList.add('ptd-old-share');}
    for(const img of document.querySelectorAll('img')){const hide=()=>img.classList.add('ptd-image-failed');img.addEventListener('error',hide,{once:true});if(img.complete&&!img.naturalWidth)hide();}
  }
  else {const b=el('button','ptd-btn','Share');b.onclick=()=>shareDialog();document.querySelector('.ptd-sitebar')?.append(b);}
 }
 document.body.append(footer());
}
window.PTDPublic={share:shareDialog,permalink,external,el,star,header,footer};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initLegacy,{once:true});else initLegacy();
})();
