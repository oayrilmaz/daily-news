(() => {
  'use strict';
  const byRegion = {
    'Africa': 'DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR LY MG MW ML MR MU YT MA MZ NA NE NG RE RW SH ST SN SC SL SO ZA SS SD TZ TG TN UG EH ZM ZW',
    'Asia': 'AF AM AZ BD BT BN KH CN GE HK IN ID JP KZ KP KR KG LA MO MY MV MN MM NP PK PH SG LK TW TJ TH TL TM UZ VN TR RU CY',
    'Central America & Caribbean': 'AI AG AW BS BB BZ BM BQ VG KY CR CU CW DM DO SV GD GP GT HT HN JM MQ MS NI PA PR BL KN LC MF VC SX TT TC VI',
    'Europe': 'AL AD AT AX BY BE BA BG HR CY CZ DK EE FO FI FR DE GI GR GG VA HU IS IE IM IT JE XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SJ SE CH TR UA GB',
    'Middle East': 'BH CY EG IR IQ IL JO KW LB OM PS QA SA SY TR AE YE',
    'North America': 'CA GL MX PM US',
    'Oceania': 'AS AU CX CC CK FJ PF GU KI MH FM NR NC NZ NU NF MP PW PG PN WS SB TK TO TV UM VU WF',
    'South America': 'AR BO BR CL CO EC FK GF GY PY PE SR UY VE',
    'Antarctica & outlying islands': 'AQ BV TF HM IO GS'
  };
  const names = new Intl.DisplayNames(['en'], {type:'region'});
  const labels = {TR:'Türkiye',GB:'United Kingdom',US:'United States',CD:'DR Congo',CG:'Republic of the Congo',
    PS:'Palestine',CI:'Côte d’Ivoire',KR:'South Korea',KP:'North Korea',TW:'Taiwan',CZ:'Czechia',HK:'Hong Kong',MO:'Macao'};
  const regions = Object.keys(byRegion);
  const countries = Array.from(new Set(Object.values(byRegion).join(' ').split(' '))).map(code => {
    const name = labels[code] || names.of(code);
    return {code,name,regions:regions.filter(region => byRegion[region].split(' ').includes(code))};
  }).sort((a,b)=>a.name.localeCompare(b.name,'en'));
  const byCode = new Map(countries.map(c=>[c.code,c]));
  const normalize = value=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const subjects=["Sports","Politics","World affairs","Business & economy","Technology","Energy & power","Health","Science & space","Climate & environment","Arts & entertainment","Education","Society & law","Travel & lifestyle","Transport","Other news"];
  // Use the published country tags only. Never infer domestic coverage
  // from an international story's first code, a dateline or archive metadata.
  const countryGroup = row => row.item.archived ? 'archive' :
    row.countries.length===1 ? 'focus' : 'international';
  const countryPriority = row => {
    const group=countryGroup(row);
    if(group==='archive')return 3;
    if(group==='international')return 2;
    return ['Sports','Arts & entertainment','Travel & lifestyle'].includes(row.item.category)?1:0;
  };
  function countryEdition(rows,code){
    if(!byCode.has(code))return [];
    return rows.filter(row=>row.countries.includes(code)).sort((a,b)=>
      b.day.localeCompare(a.day)||countryPriority(a)-countryPriority(b)||b.timestamp-a.timestamp);
  }
  function countryCounts(rows,day){
    const counts=new Map();
    for(const row of rows){
      if(row.day!==day)continue;
      for(const code of new Set(row.countries)){
        if(!byCode.has(code))continue;
        const n=counts.get(code)||{focus:0,international:0,archive:0};
        n[countryGroup(row)]++;
        counts.set(code,n);
      }
    }
    return counts;
  }
  globalThis.PTDCatalog={regions,countries,subjects,byCode,normalize,countryGroup,countryEdition,countryCounts};
})();
