/* Shared by the public timeline and the import job. Region codes here describe
   the story, never the publisher's headquarters or the reader's location. */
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
  const publisherNames = new Map(Object.entries({
    'aa.com.tr':'Anadolu Agency','economictimes.indiatimes.com':'The Economic Times',
    'realty.economictimes.indiatimes.com':'ETRealty','timesofindia.indiatimes.com':'Times of India',
    'abc.net.au':'ABC Australia','cbc.ca':'CBC','cnbc.com':'CNBC','nzherald.co.nz':'NZ Herald',
    'smh.com.au':'Sydney Morning Herald','theguardian.com':'The Guardian','gulfnews.com':'Gulf News',
    'aljazeera.com':'Al Jazeera','channelnewsasia.com':'CNA','jamaicaobserver.com':'Jamaica Observer',
    'thehindu.com':'The Hindu','allafrica.com':'allAfrica','punchng.com':'Punch',
    'businessinsider.com':'Business Insider','euronews.com':'Euronews','hindustantimes.com':'Hindustan Times',
    'rte.ie':'RTÉ','the-star.co.ke':'The Star Kenya','jamaica-gleaner.com':'The Gleaner',
    'irishtimes.com':'The Irish Times','myjoyonline.com':'JoyNews','newscientist.com':'New Scientist',
    'riotimesonline.com':'The Rio Times','arabnews.com':'Arab News','rnz.co.nz':'RNZ','si.com':'Sports Illustrated',
    'bbc.com':'BBC','bbc.co.uk':'BBC','reuters.com':'Reuters','apnews.com':'AP','cnn.com':'CNN',
    'datacenterdynamics.com':'Data Center Dynamics','pv-magazine.com':'pv magazine',
    'utilitydive.com':'Utility Dive','offshorewind.biz':'Offshore Wind','rechargenews.com':'Recharge'
  }));
  const displayPublisher = value=>publisherNames.get(value)||value;
  const synonyms = {
    US:'United States of America|American|Americans|White House|Washington DC|Washington D.C.|New York|Los Angeles|Chicago|Boston|California|Texas|Florida|North Carolina|South Carolina|Seattle|Miami|San Francisco|Alaska|Hawaii',
    GB:'UK|Britain|British|Great Britain|England|English Premier League|Scotland|Scottish|Wales|Welsh|Northern Ireland|London|Westminster|Manchester|Liverpool|Glasgow|Edinburgh',
    TR:'Turkey|Turkiye|Turkish|Turks|Istanbul|İstanbul|Ankara|Izmir|İzmir|Galatasaray|Fenerbahçe|Fenerbahce|Beşiktaş',
    CA:'Canadian|Canadians|Toronto|Ottawa|Vancouver|Quebec|Ontario|Montreal',MX:'Mexican|Mexico City',
    DE:'German|Germans|Berlin|Munich|Frankfurt|Bavaria|Bundesliga',FR:'French|Paris|Marseille|Lyon',
    IT:'Italian|Rome|Milan|Naples',ES:'Spanish|Madrid|Barcelona|La Liga',PT:'Portuguese|Lisbon',
    UA:'Ukrainian|Ukrainians|Kyiv|Kiev|Odesa',RU:'Russian|Russians|Moscow|Kremlin|St Petersburg',
    GR:'Greek|Athens',CY:'Cypriot',PL:'Polish|Warsaw',IE:'Irish|Dublin',NL:'Dutch|Amsterdam|Rotterdam',
    DK:'Danish|Copenhagen',NO:'Norwegian|Oslo',SE:'Swedish|Stockholm',FI:'Finnish|Helsinki',AT:'Austrian|Vienna',
    CH:'Swiss|Zurich|Geneva',BE:'Belgian|Brussels',CZ:'Czech Republic|Czech|Prague',RS:'Serbian|Belgrade',
    HU:'Hungarian|Budapest',RO:'Romanian|Bucharest',XK:'Kosovar',BG:'Bulgarian',BY:'Belarusian',AM:'Armenian',AZ:'Azerbaijani|Baku',
    IN:'Indian|Indians|New Delhi|Mumbai|Bengaluru|Kolkata|Bangalore|Hyderabad|Chennai',CN:'Chinese|Beijing|Shanghai|Shenzhen',
    JP:'Japanese|Tokyo|Kyoto|Osaka',KR:'South Korean|Republic of Korea|Korea South|Seoul',KP:'North Korean|Korea North|Pyongyang',
    ID:'Indonesian|Jakarta|Bali',PH:'Filipino|Manila|Philippine',MY:'Malaysian|Kuala Lumpur',VN:'Vietnamese|Hanoi|Viet Nam',
    TH:'Thai|Bangkok',PK:'Pakistani|Islamabad|Lahore|Karachi',BD:'Bangladeshi|Dhaka',NP:'Nepalese|Nepali|Kathmandu',
    AF:'Afghan|Kabul',MM:'Burma|Burmese',LK:'Sri Lankan',TW:'Taiwanese|Taipei',KH:'Cambodian',KZ:'Kazakh|Kazakhstan',
    AU:'Australian|Australians|Sydney|Melbourne|Canberra|Queensland|Brisbane',NZ:'Auckland|Wellington|New Zealander',
    EG:'Egyptian|Cairo',SA:'Saudi|Saudi Arabian|Riyadh|Jeddah',AE:'UAE|Emirati|Abu Dhabi|Dubai',QA:'Qatari|Doha',
    IL:'Israeli|Israelis|Tel Aviv',PS:'Palestinian|Palestinians|Gaza|Gaza Strip|West Bank|Palestinian Territories',
    IR:'Iranian|Tehran',IQ:'Iraqi|Baghdad',LB:'Lebanese|Beirut',SY:'Syrian|Damascus',YE:'Yemeni',JO:'Jordanian|Amman',
    BR:'Brazilian|Brasília|Rio de Janeiro|São Paulo|Sao Paulo',AR:'Argentine|Argentinian|Buenos Aires',CL:'Chilean',
    CO:'Colombian|Bogotá',PE:'Peruvian|Lima',VE:'Venezuelan|Caracas',CU:'Cuban|Havana',HT:'Haitian',EC:'Ecuadorian',JM:'Jamaican',
    ZA:'South African|Cape Town|Pretoria|Johannesburg',NG:'Nigerian|Lagos|Abuja',GH:'Ghanaian|Accra',KE:'Kenyan|Nairobi',
    UG:'Ugandan',ET:'Ethiopian|Addis Ababa',SD:'Sudanese|Khartoum',SS:'South Sudanese|Juba',LY:'Libyan',
    MA:'Moroccan|Rabat|Casablanca',TN:'Tunisian',DZ:'Algerian',CI:"Ivory Coast|Côte d'Ivoire",CD:'Democratic Republic of the Congo|Democratic Republic of Congo|Congo Democratic Republic of the|Congo-Kinshasa|DRC|Kinshasa',CG:'Congo-Brazzaville|Brazzaville',
    TZ:'Tanzanian',RW:'Rwandan',SN:'Senegalese',SO:'Somali|Mogadishu',ZW:'Zimbabwean',CM:'Cameroonian'
  };
  const normalize = value=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const word = new Map(), aliases = new Map();
  for (const c of countries){
    for (const raw of [c.name,names.of(c.code),...(synonyms[c.code]||'').split('|')]){
      const alias=normalize(raw);
      if(!alias)continue;
      aliases.set(alias,c.code);
      // Ambiguous words need explicit geographic tags or other evidence.
      if(!['georgia','jordan','chad','guinea','turkey','jersey','reunion','nice','polish','reading'].includes(alias))word.set(alias,c.code);
    }
  }
  const places=new RegExp('(?:^| )('+[...word.keys()].sort((a,b)=>b.length-a.length).join('|')+')(?= |$)','g');
  const regionWords=[
    ['Africa',/\b(?:africa|african|sahel)\b/],['Asia',/\b(?:asia|asian|asean)\b/],
    ['Europe',/\b(?:europe|european|eu|eurozone)\b/],['Middle East',/\b(?:middle east|mideast)\b/],
    ['Central America & Caribbean',/\b(?:central america|caribbean)\b/],['North America',/\bnorth america\b/],
    ['South America',/\bsouth america\b/],['Oceania',/\b(?:oceania|pacific islands)\b/]
  ];
  const topics = {
    'Sports': /\b(sports?|soccer|athletics|baseball|wickets?|cricketer|touchdowns?|pwhl\w*|boxing|swimmer\w*|grand slam|goalscorer|shutout|sprint|defensive coach|series levelling win|football|world cup|fifa|uefa|premier league|champions league|nba|nfl|mlb|nhl|ncaa|wnba|rugby|cricket|basketball|tennis|golf|hockey|olympic\w*|championships?|athletes?|paralympic\w*|formula (?:one|1)|f1|grand prix|playoffs?|tournament|wimbledon|match report|semifinals?|quarterfinals?|super bowl|test match|innings|arsenal|fenerbahce|galatasaray|cycling|motorsport|marathon|goalkeeper|goalie|batsman|batter|wicketkeeper|field goal)\b/,
    'Politics': /\b(politic\w*|president\w*|senat\w*|legislat\w*|congress\w*|elect\w*ion\w*|elected|vote[ds]?|voters?|ballot|cabinet|parliament\w*|minister\w*|lawmakers?|government|campaign|democra\w*|republicans?|governor|mayor|referendum|white house|diploma\w*|sanctions|policy|trump|erdogan|modi|putin|chancellor|prime minister|brexit|chief of staff|coalition|pm|uprisings?|impeach\w*)\b/,
    'World affairs': /\b(war|ceasefire|military|conflict|talks|summit|army|battalion|weapons|missile|peace|refugees?|diplomacy|nato|troops?|missiles?|border|drone strikes?|drones strike|(?:russian|military|ground|armed) invasion|invasion of|foreign affairs|united nations|treaty|airstrikes?|hostages?|humanitarian|embassy|protests?)\b/,
    'Business & economy': /\b(business|econom\w*|inflation|market\w*|stocks?|trade|banks?|banking|interest rates?|gdp|earnings|industr\w*|investment\w*|finance|financial|investors?|tariffs?|tax\w*|jobs?|unemployment|companies|company|acquisition|merger|exports?|imports?|retail|startup\w*|funding|wall street|shares|layoffs?|revenue|debt|currency|dollar|funds?|wages?|worker pay|ipo|crypto\w*|housing|property|real estate|billion|million)\b/,
    'Technology': /\b(tech|technolog\w*|ai|artificial intelligence|data cent(?:er|re)s?|datacent(?:er|re)s?|openai|anthropic|chatgpt|generative ai|software|hardware|chips?|semiconductors?|nvidia|microsoft|google|apple|iphone\w*|smartphones?|digital|robots?|robotics|online|cyber\w*|internet|social media|computer\w*|quantum computing|deepfake\w*|tiktok|youtube|facebook|instagram|automated|computing|android|machine learning|telecom\w*|generative|chatbots?|apps?|gadgets?|gaming)\b/,
    'Energy & power': /\b(energy|power grid|grid|electric\w*|utility|utilities|power|oil|gas|renewable\w*|solar|wind farms?|wind power|battery|batteries|bess|substations?|hvdc|transformers?|switchgear|nuclear|transmission|hydrogen|critical minerals|hydropower|photovoltaic\w*|pv|coal|lng|refineries|opec|geothermal|ferc|energy storage)\b/,
    'Health': /\b(health\w*|medicine|medic\w*|hospital\w*|cancer|flu|covid\w*|illness|disease\w*|vaccin\w*|patients?|doctors?|mental health|virus|outbreak|pandemic|surgeons?|diabetes|dementia|treatment|nutrition|public health|obesity)\b/,
    'Science & space': /\b(scien\w*|research\w*|study|studies|space|nasa|astronom\w*|physics|biology|mathematics|math|fossil\w*|archaeolog\w*|planet\w*|mars|moon|satellites?|telescope\w*|genetic\w*|chemistry|laborator\w*|discovery|rocket\w*|astronaut\w*|galax\w*|universe)\b/,
    'Climate & environment': /\b(environ\w*|climate|warming|weather|flood\w*|wildfires?|hurricane\w*|typhoon\w*|cyclones?|earthquake\w*|heatwave\w*|storms?|drought|emissions?|pollution|carbon|sustainab\w*|wildlife|conservation|biodiversity|oceans?|forests?|rainfall|snow|tornado\w*|disaster\w*)\b/,
    'Arts & entertainment': /\b(art|arts|culture|cultural|entertain\w*|music\w*|album\w*|singer\w*|artists?|concerts?|dance|theat(?:er|re)|film\w*|movies?|cinema|box office|indie|premiere|screenings|marvel|comedian|tv and radio|tv|television|hollywood|bollywood|books?|novel|shows?|festivals?|exhibition\w*|museum\w*|oscars?|grammy\w*|netflix|celebrit\w*|actor\w*|actress\w*|comedy|literature|streaming)\b/,
    'Education': /\b(education\w*|teacher\w*|schools?|professors?|colleges?|universit\w*|students?|campus|scholarships?|tuition|learning|curriculum|literacy)\b/,
    'Society & law': /\b(society|community|law|judge\w*|court\w*|crime|justice|police|murder|shooting|arrest\w*|trial|safety|human rights|civil rights|legislation|migrat\w*|immigra\w*|religio\w*|charity|freedom|lawsuit\w*|equality|violence|investigation\w*)\b/,
    'Travel & lifestyle': /\b(excursions?|cruise|travel\w*|touris\w*|food|cooking|chef|lifestyle|restaurants?|holidays?|recipes?|christmas|abroad|festive season|fitness|fashion|family|home|gardens?|hotels?|pets?|parenting|vacation|wellness|adventure)\b/,
    'Transport': /\b(transport\w*|aviation|flight\w*|airlines?|airports?|rail\w*|trains?|cars?|vehicles?|shipping|automotive|aircraft|trucks?|evs?|metro|traffic|avianca|robotaxi\w*|boeing|airbus)\b/
  };
  const subjects=[...Object.keys(topics),'Other news'];
  const country=value=>byCode.has(value)?value:aliases.get(normalize(value));
  function classify(raw) {
    const title=String(raw.title||raw.question||'');
    const tags=Array.isArray(raw.tags)?raw.tags.filter(t=>typeof t==='string'):[];
    const categories=[raw.category,...tags].filter(Boolean);
    let sourceTopic='',sectionCode='';
    if(typeof raw.url==='string')try{
      const url=new URL(raw.url);
      // A sports story may name only a club or a player. Match publisher
      // sections, not random keywords in the article slug or query.
      const parts=url.pathname.toLowerCase().split('/').slice(1,-1);
      if(parts.some(p=>['nfl','us-news','us-politics'].includes(p)))sectionCode='US';
      if(parts.some(p=>['uk-news','uk-politics'].includes(p)))sectionCode='GB';
      const sportHost=/(^|\.)(espn(cricinfo)?|skysports|nba|mlb|fifa|uefa|nfl|nhl|formula1|cbssports|si|goal|motorsport)\.com$|(^|\.)sportsnet\.ca$/.test(url.hostname);
      if(sportHost||parts.some(p=>/^(sport|sports|nfl|nba|mlb|nhl|soccer|cricket|football|tennis|rugby|motorsport|olympics)$/.test(p)))sourceTopic='Sports';
      else if(/(^|\.)(techcrunch|wired|arstechnica|theverge|engadget|datacenterdynamics)\.com$/.test(url.hostname))sourceTopic='Technology';
      else if(/(^|\.)(pv-magazine\.com|rechargenews\.com|utilitydive\.com|offshorewind\.biz|energy\.gov|ferc\.gov)$/.test(url.hostname))sourceTopic='Energy & power';
      else if(/(^|\.)(variety|rollingstone|deadline|hollywoodreporter|billboard|pitchfork)\.com$/.test(url.hostname))sourceTopic='Arts & entertainment';
      else if(/(^|\.)(sciencenews\.org|space\.com|nasa\.gov|science\.org|nature\.com|phys\.org|scientificamerican\.com)$/.test(url.hostname))sourceTopic='Science & space';
      else if(/(^|\.)(medicalxpress\.com|statnews\.com|who\.int)$/.test(url.hostname))sourceTopic='Health';
      for(const p of parts){
        if(/^(politics|elections|arts|entertainment|music|culture|business|economy|tech|technology|health|travel|fashion|property|environment|climate|science|education|transport|tv-and-radio|recipes|energy|gaming|world-news)$/.test(p)){
          const key=normalize(p);
          if(!sourceTopic)sourceTopic=Object.keys(topics).find(n=>topics[n].test(key))||'';
          categories.push(key);
        }
      }
    }catch{/* Feed entries without a URL can still carry explicit labels. */}
    const text=normalize([title, ...categories].join(' '));
    const placesText=normalize(title);
    const area=Array.isArray(raw.regions)?raw.regions:[];
    const codes=new Set([sectionCode,raw.country,...(Array.isArray(raw.countries)?raw.countries:[]),
      ...area,...tags].map(country).filter(Boolean));
    for(const m of placesText.matchAll(places))codes.add(word.get(m[1]));
    if(/\bU\.?S(?:\.?A)?\b(?!\$)/.test(title))codes.add('US');
    if(/\bU\.K\b/.test(title))codes.add('GB');
    if(/\bTurkey\b/.test(title)&&!/(?:thanksgiving|roast|turkey (?:dinner|sandwich|recipe|meat|breast))/i.test(title))codes.add('TR');
    if(/\bPolish\b/.test(title))codes.add('PL');
    const detected=new Set([...codes].flatMap(code=>byCode.get(code).regions));
    const regionText=normalize([raw.region,...area,...tags,title].join(' '));
    for(const [name,test] of regionWords)if(test.test(regionText))detected.add(name);
    const detectedTopics=Object.keys(topics).filter(name=>topics[name].test(text));
    const titleTopics=detectedTopics.filter(name=>topics[name].test(placesText));
    const matches=[...new Set([sourceTopic,...titleTopics,...detectedTopics].filter(Boolean))];
    if(!matches.length)matches.push('Other news');
    return {countries:[...codes],regions:[...detected],subjects:matches};
  }
  globalThis.PTDCatalog={regions,countries,subjects,byCode,classify,normalize,displayPublisher};
})();
