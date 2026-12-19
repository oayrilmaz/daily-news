/* Theme legacy CSS declarations without rewriting markup, data, layout or behavior.
   Scope to same-origin styles; preserve graphic fills/strokes and semantic status colors. */
(()=>{'use strict';
const root=document.documentElement;if(!root.dataset.ptdSurface)return;
const rgb=/#[0-9a-f]{8}\b|#[0-9a-f]{6}\b|#[0-9a-f]{4}\b|#[0-9a-f]{3}\b|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+(?:\s*,\s*[\d.]+)?\s*\)|\b(?:white|black)\b/gi;
function parse(m){if(m.toLowerCase()==='white')return [255,255,255,1];if(m.toLowerCase()==='black')return [0,0,0,1];if(m[0]==='#'){let h=m.slice(1);if(h.length===3||h.length===4)h=[...h].map(x=>x+x).join('');return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16),h.length===8?parseInt(h.slice(6),16)/255:1];}const nums=m.match(/[\d.]+/g).map(Number);return [...nums.slice(0,3),nums[3]??1]}
function palette(m,kind){const [r,g,b,a]=parse(m);if(a===0)return m;const max=Math.max(r,g,b),min=Math.min(r,g,b),lum=.2126*r+.7152*g+.0722*b,sat=max-min;let c;
 const signal=sat>45&&((r>g*1.3&&r>b*1.3)||(g>r*1.25&&g>b*1.05)); // red and green statuses
 if(kind==='text'){if(signal)c= r>g?[255,151,138]:[121,214,163];else if(sat>90&&lum>80&&lum<200)c=[255,157,92];else {const v=lum<70?235:lum<135?187:lum<205?167:235;c=[v,v,v];}return 'rgb('+c.join(',')+')';}
 if(kind==='border'){if(signal)c=r>g?[111,54,48]:[48,104,71];else c=[65,65,65];}
 else if(signal&&lum<175)c=r>g?[48,25,23]:[22,43,32];else if(sat>36&&lum<190)c=[42,27,17];else {const v=lum<30?Math.round(lum):lum<95?20:lum<180?24:lum<245?19:16;c=[v,v,v];}
 return a<1?'rgba('+c.join(',')+','+Math.max(a,kind==='border'?.55:.3).toFixed(2)+')':'rgb('+c.join(',')+')';
}
const touched=new WeakSet();
function skin(style){if(!style||touched.has(style))return;touched.add(style);
 for(const key of Array.from(style)){let kind;if(key==='color'||key==='-webkit-text-fill-color')kind='text';else if(key==='background'||key==='background-color'||key==='background-image')kind='bg';else if(/^border(?:-(?:top|right|bottom|left))?(?:-color)?$/.test(key)||key==='outline-color')kind='border';else continue;
  const val=style.getPropertyValue(key);if(/url\(/i.test(val))continue;const out=val.replace(rgb,m=>palette(m,kind));if(out!==val)style.setProperty(key,out,style.getPropertyPriority(key));
 }}
function rules(rs){for(const r of rs){if(r.style){if(r.selectorText?.includes('ptd-')||r.selectorText?.includes('data-ptd-surface'))continue;skin(r.style);}if(r.cssRules)rules(r.cssRules);}}
function sheets(){for(const s of document.styleSheets){if(s.href&&(!s.href.startsWith(location.origin)||s.href.includes('/ptd-')))continue;if(s.ownerNode?.id==='ptd-theme')continue;try{rules(s.cssRules)}catch{}}}
function inline(node){if(node.nodeType!==1)return;if(node.matches('[style]')&&!node.closest('.ptd-sitebar,.ptd-footer,.ptd-share-dialog'))skin(node.style);node.querySelectorAll?.('[style]').forEach(x=>{if(!x.closest('.ptd-sitebar,.ptd-footer,.ptd-share-dialog'))skin(x.style);});}
function start(){sheets();inline(document.body);new MutationObserver(records=>{let refresh=false;for(const r of records)for(const n of r.addedNodes){if(n.nodeType!==1)continue;if(n.matches('style,link[rel=stylesheet]')||n.querySelector('style,link[rel=stylesheet]'))refresh=true;inline(n);}if(refresh)sheets()}).observe(document.body,{childList:true,subtree:true});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
