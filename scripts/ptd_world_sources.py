"""Collect public headline metadata only. Does not visit news links or call AI.
GDELT GKG 2.1 English records: https://www.gdeltproject.org/data.html
Global Voices headline RSS: https://globalvoices.org/feeds/
"""
import html
import io
import json
import re
import sys
import zipfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree as ET

UTC = timezone.utc
BASE = 'https://data.gdeltproject.org/gdeltv2/'
GV = 'https://globalvoices.org/feed/'
MIB = 1024 * 1024
TITLE = re.compile(r'<PAGE_TITLE>(.*?)</PAGE_TITLE>', re.I | re.S)
STAMP = '%Y%m%d%H%M%S'

# Source domains, not story locations. No requests are made to these hosts.
OUTLETS = set("""
apnews.com reuters.com bbc.com bbc.co.uk cnn.com news.sky.com france24.com dw.com euronews.com
aljazeera.com theguardian.com npr.org pbs.org cbsnews.com abcnews.go.com nbcnews.com usatoday.com
politico.com thehill.com axios.com nytimes.com washingtonpost.com latimes.com seattletimes.com
abc.net.au sbs.com.au rnz.co.nz smh.com.au nzherald.co.nz stuff.co.nz fijitimes.com.fj
cbc.ca ctvnews.ca globalnews.ca thestar.com theglobeandmail.com nationalpost.com
thejournal.ie rte.ie irishtimes.com independent.co.uk itv.com standard.co.uk telegraph.co.uk
lemonde.fr swissinfo.ch politico.eu euractiv.com yle.fi tvpworld.com kyivindependent.com
balkaninsight.com euobserver.com pravda.com.ua ekathimerini.com english.elpais.com
dailysabah.com hurriyetdailynews.com aa.com.tr trtworld.com turkiyetoday.com arabnews.com
thenationalnews.com timesofisrael.com haaretz.com gulfnews.com jordantimes.com khaleejtimes.com
middleeasteye.net dawn.com thenews.com.pk thedailystar.net kathmandupost.com hindustantimes.com
indianexpress.com thehindu.com ndtv.com timesofindia.indiatimes.com indiatoday.in economictimes.indiatimes.com
channelnewsasia.com straitstimes.com scmp.com japantimes.co.jp nhk.or.jp kyodonews.net
koreatimes.co.kr koreaherald.com yonhapnews.co.kr yna.co.kr taipeitimes.com taiwannews.com.tw
thejakartapost.com bangkokpost.com thestar.com.my malaymail.com inquirer.net philstar.com
rappler.com vnexpress.net vietnamnews.vn asia.nikkei.com chinadaily.com.cn
africanews.com allafrica.com news24.com dailymaverick.co.za mg.co.za nation.africa
theeastafrican.co.ke monitor.co.ug the-star.co.ke punchng.com premiumtimesng.com
guardian.ng graphic.com.gh myjoyonline.com newtimes.co.rw english.ahram.org.eg moroccoworldnews.com
mexiconewsdaily.com buenosairesherald.com batimes.com.ar riotimesonline.com brasildefato.com.br
agenciabrasil.ebc.com.br colombiareports.com latinamericareports.com ticotimes.net
jamaica-gleaner.com caribbeannewsnow.com jamaicaobserver.com en.mercopress.com
espn.com espncricinfo.com skysports.com sportsnet.ca nba.com olympics.com motorsport.com
formula1.com goal.com fifa.com uefa.com mlb.com nfl.com nhl.com cbssports.com si.com
bloomberg.com cnbc.com wsj.com ft.com businessinsider.com forbes.com fortune.com marketwatch.com
wired.com techcrunch.com arstechnica.com theverge.com engadget.com scientificamerican.com
nature.com science.org newscientist.com sciencenews.org space.com nasa.gov esa.int who.int
statnews.com medicalxpress.com news.un.org unicef.org un.org worldbank.org
carbonbrief.org insideclimatenews.org mongabay.com phys.org nationalgeographic.com
billboard.com rollingstone.com variety.com hollywoodreporter.com deadline.com pitchfork.com
theconversation.com smithsonianmag.com artnews.com architecturaldigest.com smithsonian.edu
""".split())


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(url, cap):
    request = Request(url, headers={'User-Agent': 'PTDToday/1.0 (+https://ptdtoday.com/)'})
    with build_opener(NoRedirect).open(request, timeout=18) as response:
        raw = response.read(cap+1)
        if len(raw) > cap:
            raise ValueError('Response exceeded limit')
        return raw


def timestamp(t):
    return t.astimezone(UTC).isoformat(timespec='seconds').replace('+00:00', 'Z')


def warn(message):
    print('::warning::'+message, file=sys.stderr)


def clean(text):
    text = html.unescape(html.unescape(str(text or '')))
    text = re.sub(r'<[^>]*>', '', text)
    return ' '.join(text.split()).strip()


def allowed(link):
    try:
        url = urlsplit(link)
        if url.scheme != 'https' or url.username is not None or url.password is not None or url.port:
            return False
        if not url.path.strip('/') or '\\' in link or len(link) > 1500:
            return False
        name = (url.hostname or '').lower()
        return any('.'.join(name.split('.')[i:]) in OUTLETS for i in range(len(name.split('.'))-1))
    except ValueError:
        return False


def locations(field):
    # Use place names, never interpret FIPS codes as ISO codes. Prefer repeated
    # country mentions near the start. A single multi-country list is ambiguous.
    seen = []
    for raw in field.split(';')[:24]:
        bits = raw.split('#')
        if len(bits) < 9:
            continue
        name = bits[1].split(',')[-1].strip()
        if not name or len(name) > 70:
            continue
        try:
            offset = int(bits[-1])
        except ValueError:
            continue
        if 0 <= offset <= 1600:
            seen.append((offset, name))
    counts = Counter(name for _, name in sorted(seen))
    return [name for name, n in counts.most_common(2) if n >= 2 or len(counts) == 1]


def read_gkg(raw, batch):
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        members = [m for m in archive.infolist() if m.filename.lower().endswith('gkg.csv')]
        if len(members) != 1 or members[0].file_size > 160 * MIB:
            raise ValueError('Unexpected GKG archive')
        # Never extract archive paths to disk.
        with archive.open(members[0]) as stream:
            for line in stream:
                if len(line) > 2*MIB:
                    continue
                row = line.decode('utf-8', errors='replace').rstrip('\r\n').split('\t', 26)
                if len(row) != 27 or row[2] != '1' or '-T' in row[0] or not allowed(row[4]):
                    continue
                m = TITLE.search(row[26])
                if not m:
                    continue
                title = clean(m.group(1))
                if not 16 <= len(title) <= 260 or '\ufffd' in title:
                    continue
                yield {'url':row[4], 'title':title, 'indexed':timestamp(batch),
                       'countries':locations(row[10]), 'via':'gdelt'}


def read_voices(raw):
    if re.search(br'<!DOCTYPE|<!ENTITY', raw, re.I):
        raise ValueError('Unsafe XML')
    for item in ET.fromstring(raw).findall('./channel/item'):
        title, url = clean(item.findtext('title')), (item.findtext('link') or '').strip()
        if not url.startswith('https://globalvoices.org/') or not 12 <= len(title) <= 260:
            continue
        try:
            date = parsedate_to_datetime(item.findtext('pubDate') or '')
            if not date.tzinfo:
                continue
        except (TypeError, ValueError, OverflowError):
            continue
        yield {'url':url,'title':title, 'published':timestamp(date),
               'tags':[clean(t.text)[:66] for t in item.findall('category')[:24]],
               'author':clean(item.findtext('{http://purl.org/dc/elements/1.1/}creator'))[:100],
               'via':'globalvoices'}


def collect(get=fetch, now=None):
    now = now or datetime.now(UTC)
    found = []
    try:
        raw = get(BASE+'lastupdate.txt', 32768).decode('ascii')
        marker = re.search(r'/(\d{14})\.gkg\.csv\.zip\b',raw,re.I)
        if not marker:
            raise ValueError('No timestamp')
        batch = datetime.strptime(marker[1], STAMP).replace(tzinfo=UTC)
        if not timedelta(0) <= now-batch <= timedelta(hours=24):
            raise ValueError('Stale timestamp')
    except Exception as error:
        warn('GDELT update index unavailable ('+type(error).__name__+'). Trying recent UTC batches.')
        t = now - timedelta(minutes=75)
        batch = t.replace(minute=t.minute//15*15,second=0,microsecond=0)
    # Sample every two hours plus adjacent recent batches to improve the
    # chance of finding independent reports of the same event. All requests
    # are still fixed-host, size/time limited and do not fetch publisher pages.
    offsets = [0, 15, 30, 45] + list(range(120, 24*60, 120))
    slots = [batch - timedelta(minutes=m) for m in offsets]
    def read_slot(slot):
        try:
            rows = list(read_gkg(get(BASE + slot.strftime(STAMP)+'.gkg.csv.zip', 24*MIB),slot))
            print(f'GDELT {timestamp(slot)} — {len(rows)} candidates', file=sys.stderr)
            return rows
        except Exception as error:
            warn(f'GDELT {timestamp(slot)} unavailable ({type(error).__name__})')
            return []
    with ThreadPoolExecutor(max_workers=3) as executor:
        for rows in executor.map(read_slot, slots):
            found.extend(rows)
    if not found:
        warn('GDELT returned no eligible headlines. Checking Global Voices.')
    try:
        found.extend(list(read_voices(get(GV, 6*MIB))))
    except Exception as error:
        warn(f'Global Voices unavailable ({type(error).__name__})')
    return found


if __name__ == '__main__':
    print(json.dumps(collect(), ensure_ascii=False))
