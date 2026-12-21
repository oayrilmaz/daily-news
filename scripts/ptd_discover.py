"""Find direct, publicly readable evidence before either editorial request.

Only the fixed sections supplied by the publisher script and their same-host
article links can be read. Nothing from a model or the existing feed is a
request target. Section titles rank leads and never count as evidence.
"""
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import importlib.util
from itertools import combinations
import json
from pathlib import Path
import re
import sys
import time
import unicodedata
from urllib.parse import urljoin, urlsplit

# Python runs in isolated mode. Load exactly the adjacent checked-in reader.
spec = importlib.util.spec_from_file_location("ptd_reader", Path(__file__).with_name("ptd_source_pages.py"))
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)

MAX_ARTICLES = 32
PER_HOST = 5
HORIZON = 180
EXCLUDE = re.compile(r"/(?:login|signin|shop|author|tag|topic|video|videos|podcast|live|liveblog|"
                     r"opinion|analysis|comment|sponsored|advertorial|search|gallery|photos|"
                     r"account|logout|settings|signup|privacy|subscribe|offers|donate|contact|register)(?:/|$)|"
                     r"\.(?:xml|json|rss|svg|jpeg|jpg|webp|gif|png|mp4|pdf|zip)$", re.I)
STOP = set("""about after against ahead amid among another around back before being behind breaking
business could down during first following from have into international just last latest live more most
near news next over people report reports said says season second since some than that their them then
there these they this those time today under what where when which while will with world year years
story watch read click article full here video view open headlines updates update hours minute minutes
sunday monday tuesday wednesday thursday friday saturday january february march april june july august
september october november december""".split())


def tokens(value):
    text = unicodedata.normalize("NFKD", value.casefold())
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    words = re.findall(r"[a-z]{4,}|[0-9]{2,}", text)
    return {w[:-1] if w.endswith("s") and len(w) > 5 and not w.endswith("ss") else w
            for w in words if w not in STOP and not re.fullmatch(r"20\d\d", w)}


def address(base, href, hosts):
    if (not href or len(href) > 1500 or href.startswith("//") or
            re.search(r"[\x00-\x20\\#?\x7f]|(?:^|/)\.{1,2}(?:/|$)", href)):
        return None
    try:
        url = urljoin(base, href)
        u = r.checked_url(url, hosts)
        if (u.netloc != urlsplit(base).netloc or url == base or EXCLUDE.search(u.path)
                or len(u.path) < 12 or (u.path.count("/") < 2 and "-" not in u.path)):
            return None
        return url
    except (ValueError, r.Hold):
        return None


class Section(r.Article):
    def __init__(self, base, hosts):
        super().__init__()
        self.base, self.hosts = base, hosts
        self.links, self.capture = {}, None

    def handle_starttag(self, tag, attrs):
        super().handle_starttag(tag, attrs)
        if tag == "a":
            self.capture = None
            a = dict(attrs)
            if (len(self.links) >= 50 or not self.stack or self.stack[-1][1] or
                    {"sponsored", "ugc", "nofollow"}.intersection((a.get("rel") or "").lower().split())):
                return
            url = address(self.base, a.get("href"), self.hosts)
            if url:
                self.capture = (url, [])

    def handle_data(self, value):
        super().handle_data(value)
        if self.capture and self.stack and not self.stack[-1][1]:
            self.capture[1].append(value)

    def handle_endtag(self, tag):
        if tag == "a" and self.capture:
            url, parts = self.capture
            self.capture = None
            label = r.tidy(" ".join(parts))
            if 20 <= len(label) <= 380 and len(tokens(label)) >= 2:
                self.links.setdefault(url, label[:200])
        super().handle_endtag(tag)

    def leads(self, html):
        self.feed(html)
        self.close()
        if self.restricted or r.GATED.search(r.tidy(" ".join(self.visible))):
            raise r.Hold("restricted")
        if self.canonical and urljoin(self.base, self.canonical) != self.base:
            raise r.Hold("canonical_mismatch")
        return self.links


class Publisher:
    """One worker per host. A refusal ends access to that host for the run."""
    def __init__(self, section, hosts, deadline):
        self.section, self.hosts, self.deadline = section, hosts, deadline
        self.host = r.checked_url(section, hosts).hostname
        self.rules, self.stopped = None, False
        self.counts, self.links = Counter(), {}
        self.requests = 0

    def fetch(self, url):
        u = r.checked_url(url, self.hosts)
        if self.stopped or u.hostname != self.host or u.query:
            raise r.Hold("unsafe_url")
        delay = r.robots_delay(self.rules, u.path)
        if time.monotonic() + delay + 8 > self.deadline:
            raise r.Hold("budget")
        time.sleep(delay)
        return r.get(self.host, u.path)

    def load(self):
        try:
            if time.monotonic() + 8 > self.deadline:
                raise r.Hold("budget")
            self.rules = r.get(self.host, "/robots.txt", True)
            self.links = Section(self.section, self.hosts).leads(self.fetch(self.section))
            self.counts["leads"] = len(self.links)
        except r.Hold as exc:
            self.counts["index_" + exc.args[0]] += 1
        except Exception:
            self.counts["index_network" if self.rules is not None else "robots_unknown"] += 1
        return self

    def read(self, url, now):
        if url not in self.links or self.stopped or self.requests >= PER_HOST:
            return None
        self.requests += 1
        try:
            row = r.extract(self.fetch(url), url, None, as_of=now)
            row["section"] = self.section
            self.counts["read"] += 1
            return row
        except r.Hold as exc:
            failure = exc.args[0]
        except Exception:
            failure = "network"
        self.counts[failure] += 1
        if failure in {"access_denied", "unsafe_address", "network", "budget"}:
            self.stopped = True
        return None


def overlaps(labels):
    """Sparse term index. A match is a reason to read, never to publish."""
    words = [tokens(label) for label in labels]
    containing = defaultdict(list)
    for index, terms in enumerate(words):
        for term in terms:
            containing[term].append(index)
    weights = Counter()
    for term, indexes in containing.items():
        if len(indexes) > max(24, len(labels) // 8):
            continue
        for a, b in combinations(indexes, 2):
            weights[a, b] += 1
    matches = []
    for (a, b), count in weights.items():
        shared = words[a] & words[b]
        if count < 2 or not any(w.isalpha() for w in shared):
            continue
        score = count + 2 * count / len(words[a] | words[b])
        matches.append((-score, a, b))
    return [(a, b) for _, a, b in sorted(matches)]


def discover(request):
    now = dt.datetime.fromisoformat(request["now"].replace("Z", "+00:00"))
    if now.tzinfo is None:
        raise ValueError("Missing time zone")
    now = now.astimezone(dt.timezone.utc)
    sections, hosts = request["sections"], request["domains"]
    if not (2 <= len(sections) <= 28 and 1 <= len(hosts) <= 100):
        raise ValueError("Invalid section batch")
    deadline = time.monotonic() + HORIZON
    sites = [Publisher(url, hosts, deadline) for url in sections]
    if len({p.host for p in sites}) != len(sites):
        raise ValueError("Repeated publisher host")
    prior = set(request.get("exclude", []))
    pages, checked = {}, set()
    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(Publisher.load, sites))
        leads = [(p, url, label) for p in sites for url, label in p.links.items() if url not in prior]
        matches = [(a, b) for a, b in overlaps([label for _, _, label in leads])
                   if leads[a][0] is not leads[b][0]]
        # Try an assortment of publishers. Later waves reuse good pages and
        # seek alternatives if an outlet was inaccessible on the first wave.
        while len(checked) < MAX_ARTICLES and time.monotonic() < deadline:
            wave = {}
            for a, b in matches:
                if any(i in checked and i not in pages for i in (a, b)):
                    continue
                need = [i for i in (a, b) if i not in checked and i not in wave.values()]
                if not need or len(checked) + len(wave) + len(need) > MAX_ARTICLES:
                    continue
                if any(leads[i][0].stopped or leads[i][0].requests >= PER_HOST or
                       leads[i][0] in wave for i in need):
                    continue
                for i in need:
                    wave[leads[i][0]] = i
                if len(wave) >= 10:
                    break
            if not wave:
                break
            jobs = {i: pool.submit(p.read, leads[i][1], now) for p, i in wave.items()}
            for i, job in jobs.items():
                checked.add(i)
                page = job.result()
                if page:
                    pages[i] = page
    rows = list(pages.values())
    # Check again using actual dated articles, never just the section link.
    pairs = overlaps([row["heading"] + " " + row["lines"][0][:220] for row in rows])
    pairs = [(a, b) for a, b in pairs if rows[a]["section"] != rows[b]["section"]]
    return {"pages": rows, "pairs": pairs, "checked": len(checked),
            "sites": [{"section": p.section, "counts": dict(p.counts)} for p in sites]}


if __name__ == "__main__":
    try:
        data = json.loads(sys.stdin.buffer.read(512_000).decode("utf-8"))
        sys.stdout.write(json.dumps(discover(data), ensure_ascii=True))
    except Exception:
        sys.exit("Publisher discovery could not be completed.")
