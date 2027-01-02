// The writer and reviewer group developments semantically. This final check
// catches alternate titles and perspectives even when they use different URLs.
const common = new Set(('and the this that with from into for after over under amid across during '+
  'its has have was were says said new latest today report reports update news fresh more '+
  'against while about their also another before than first second third again '+
  'sunday monday tuesday wednesday thursday friday saturday january february march april may june '+
  'july august september october november december').split(' '));

function terms(text) {
  const normalized = text.toLowerCase().normalize('NFKC')
    .replace(/\b(?:united states|u\.?s\.?a?\b|american)\b/g,'usa')
    .replace(/\b(?:israeli|israelis)\b/g,'israel')
    .replace(/\biranian(s)?\b/g,'iran')
    .replace(/\b(?:air[ -]?strikes?|strikes?|struck|bombing|bombed|attacks?|attacked|raids?)\b/g,'strike')
    .replace(/\b(?:wins?|beat|beats|defeats?|defeated)\b/g,'win');
  return new Set((normalized.match(/[\p{L}\d]{3,}/gu)||[]).filter(w=>!common.has(w)&&!/^20\d\d$/.test(w)));
}
function shared(a,b) {
  return [...a].filter(word=>b.has(word)).length;
}
const lead=x=>x.summary||x.paragraphs?.[0]?.text||'';

export function sameNewsEvent(a,b) {
  if (!a.title || !b.title) return false;
  if (a.title.trim().toLowerCase()===b.title.trim().toLowerCase()) return true;
  if (a.event_date && b.event_date && Math.abs(Date.parse(a.event_date)-Date.parse(b.event_date))>86400000)
    return false;
  if (a.countries?.length && b.countries?.length && !a.countries.some(c=>b.countries.includes(c))) return false;
  const left=terms(a.title),right=terms(b.title);
  const matches=shared(left,right),shorter=Math.min(left.size,right.size);
  if (matches>=4 && matches>=.7*shorter) return true;
  if (matches<2) return false;
  const x=terms(a.title+' '+lead(a)),y=terms(b.title+' '+lead(b));
  // Multiple desks can lead with different sides of a military exchange.
  // Require a common action and two named countries, never a country by itself.
  if (x.has('strike') && y.has('strike') && a.event_date===b.event_date &&
      a.countries?.filter(c=>b.countries?.includes(c)).length>=2 &&
      shared(x,y)>=5 && (left.has('strike')||right.has('strike'))) return true;
  return matches>=3 && shared(x,y)>=Math.max(6,.55*Math.min(x.size,y.size));
}
