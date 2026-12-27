"""Read public pages for one editorial review. Python stdlib only.

Input/output are anonymous pipes. No files, cookies, proxy settings, redirects,
scripts or article images. An inaccessible source is never represented as read.
"""
import concurrent.futures
import datetime as dt
from fnmatch import fnmatchcase
from html.parser import HTMLParser
import http.client
import ipaddress
import json
import re
import socket
import ssl
import sys
import time
from urllib.parse import urlsplit, urljoin, unquote

BOT = "PTDTodayEvidence"
HEADERS = {"User-Agent": BOT + "/1.0 (+https://ptdtoday.com/support.html)",
           "Accept-Encoding": "identity", "Connection": "close"}
CTX = ssl.create_default_context()
MAX_HTML = 2_500_000
MAX_ROBOTS = 550_000
MAX_FEED = 1_000_000
HTML_TYPES = ("text/html", "application/xhtml+xml")
FEED_TYPES = ("application/rss+xml", "application/atom+xml", "application/xml", "text/xml")
NO_USE = re.compile(r"\b(?:noai|noindex|nosnippet|noarchive|nocache|notranslate|none)\b|max-snippet\s*:\s*\d", re.I)


class Hold(Exception):
    pass


def checked_url(raw, hosts):
    if (not isinstance(raw, str) or not raw.isascii() or len(raw) > 1500 or
            re.search(r"[\x00-\x20\\#\x7f]|%(?:00|2f|5c|0a|0d|25)", raw, re.I)):
        raise Hold("unsafe_url")
    u = urlsplit(raw)
    if (u.scheme != "https" or not u.hostname or u.netloc != u.hostname or
            not re.fullmatch(r"[a-z0-9][a-z0-9.-]*[a-z0-9]", u.hostname) or
            not any(u.hostname in (domain, "www." + domain) for domain in hosts) or
            len(u.path) < 2 or u.path.startswith("//") or
            any(p in (".", "..") for p in unquote(u.path).split("/")) or
            re.search(r"(?i)(?:^|&)(?:key|api_key|token|signature|auth|code|session|access_token)=", unquote(u.query))):
        raise Hold("unsafe_url")
    return u


def addresses(host):
    results = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    usable = []
    for family, socktype, proto, _, addr in results:
        ip = ipaddress.ip_address(addr[0])
        if (not ip.is_global or ip.is_multicast or ip.is_reserved or
                getattr(ip, "ipv4_mapped", None) or getattr(ip, "sixtofour", None)
                or getattr(ip, "teredo", None)):
            raise Hold("unsafe_address")
        usable.append((family, socktype, proto, addr))
    if not usable:
        raise Hold("network")
    # Pin the checked address and retain the site hostname for TLS and Host.
    return min(usable, key=lambda x: x[0] != socket.AF_INET)


class PublicHTTPS(http.client.HTTPSConnection):
    def connect(self):
        family, kind, proto, addr = addresses(self.host)
        conn = socket.socket(family, kind, proto)
        try:
            conn.settimeout(self.timeout)
            conn.connect(addr)
            self.sock = CTX.wrap_socket(conn, server_hostname=self.host)
        except BaseException:
            conn.close()
            raise


def get(host, path, robots=False, *, feed=False):
    types = FEED_TYPES if feed else HTML_TYPES
    conn = PublicHTTPS(host, timeout=7, context=CTX)
    try:
        conn.request("GET", path, headers={**HEADERS, "Accept": "text/plain" if robots else ", ".join(types)})
        r = conn.getresponse()
        if robots and r.status in (404, 410):
            return ""
        if r.status != 200:
            if r.status in (401, 402, 403, 429, 451):
                raise Hold("access_denied")
            if 300 <= r.status < 400:
                raise Hold("redirect")
            if r.status in (404, 410):
                raise Hold("missing_page")
            raise Hold("network")
        content_type = r.headers.get_content_type()
        if robots:
            if content_type not in ("text/plain", "text/robots", "application/octet-stream"):
                raise Hold("robots_unknown")
        else:
            if content_type not in types:
                raise Hold("not_html")
            if (NO_USE.search(" ".join(r.headers.get_all("X-Robots-Tag", []))) or
                    r.headers.get("TDM-Reservation", "").strip() == "1" or
                    "no-store" in r.headers.get("Cache-Control", "").lower()):
                raise Hold("restricted")
        if r.headers.get("Content-Encoding", "identity").lower() != "identity":
            raise Hold("encoding")
        limit = MAX_ROBOTS if robots else MAX_FEED if feed else MAX_HTML
        body = r.read(limit + 1)
        if len(body) > limit:
            raise Hold("too_large")
        charset = r.headers.get_content_charset("utf-8").lower()
        if charset not in {"utf-8", "utf8", "us-ascii", "iso-8859-1", "windows-1252"}:
            raise Hold("encoding")
        return body.decode(charset, "strict").lstrip("\ufeff")
    finally:
        conn.close()


def robots_delay(body, path):
    """Apply the more restrictive of the named group and the wildcard policy."""
    if re.search(r"(?i)<(?:!doctype|html\b|body\b)", body):
        raise Hold("robots_unknown")
    groups = []
    agents, rules = [], []
    for line in body.splitlines():
        name, colon, value = line.split("#", 1)[0].partition(":")
        if not colon:
            continue
        name, value = name.strip().lower(), value.strip()
        if name == "user-agent":
            if rules:
                groups.append((agents, rules))
                agents, rules = [], []
            agents.append(value.lower())
        elif agents and name in ("allow", "disallow", "crawl-delay", "content-signal", "request-rate"):
            rules.append((name, value))
    groups.append((agents, rules))
    delay = 0.4
    for agents, rules in groups:
        if not any(a and (a == "*" or a in BOT.lower()) for a in agents):
            continue
        for key, v in rules:
            if key == "content-signal" and re.search(r"ai-(?:input|train)\s*=\s*no", v, re.I):
                raise Hold("restricted")
            if key == "crawl-delay":
                if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", v) or float(v) > 4:
                    raise Hold("robots_denied")
                delay = max(delay, float(v))
            if key == "request-rate":
                raise Hold("robots_denied")
            # Conservative. Do not use exceptions to a matching Disallow.
            if key == "disallow" and v:
                if len(v) > 1000:
                    raise Hold("robots_unknown")
                pattern = unquote(v.rstrip("$")).replace("[", "[[]").replace("?", "[?]")
                pattern += "" if v.endswith("$") else "*"
                if any(fnmatchcase(unquote(p), pattern) for p in (path, path.split("?", 1)[0])):
                    raise Hold("robots_denied")
    return delay


def tidy(s):
    return " ".join(s.split())


def dates_for(raw):
    if not isinstance(raw, str) or not re.match(r"^\d{4}-\d\d-\d\d(?:$|[ T])", raw):
        return set()
    try:
        t = dt.datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return set()
    days = {t.date().isoformat()}
    if t.tzinfo:
        days.add(t.astimezone(dt.timezone.utc).date().isoformat())
    return days


VOID = set("area base br col embed hr img input link meta param source track wbr".split())
IGNORE = set("aside nav header footer form template noscript script style svg figure dialog iframe button".split())
MODIFICATION = re.compile(r"(?<![a-z0-9])(?:last[-_ ]?|date[-_ ]?)?(?:modified|updated)(?![a-z0-9])", re.I)
JUNK = re.compile(r"(?:^|[ _-])(?:related|recommendations?|comments?|menu|sponsor(?:ed)?|share|teaser|promo|newsletter|sidebar|advertisement|cookie|hidden|visually-hidden)(?:$|[ _-])", re.I)
GATED = re.compile(r"(?:subscribe|sign in|log in|register|become a subscriber) (?:now )?to (?:keep |continue )?(?:read|view|access)|(?:for|available to) (?:our )?subscribers only|verify (?:that )?you are (?:a )?human|access denied|just a moment\.\.\.|enable javascript and cookies|captcha verification|please disable your ad blocker", re.I)


# Only fixed agency labels cross the reader boundary. Attribution is a
# reason to reject a pair, never evidence that two accounts are independent.
AGENCIES = {
    "Yonhap": re.compile(r"\bYonhap\b", re.I),
    "AAP": re.compile(r"\b(?:AAP|Australian Associated Press)\b", re.I),
    "Canadian Press": re.compile(r"\bCanadian Press\b", re.I),
    "Reuters": re.compile(r"\breuters\b", re.I),
    "AP": re.compile(r"\bA\.?P\b|(?<!Australian )\bassociated press\b", re.I),
    "AFP": re.compile(r"\bAFP\b|\bagence france[ –-]presse\b", re.I),
    "Xinhua": re.compile(r"\bxinhua\b", re.I),
    "Anadolu": re.compile(r"\banadolu\b", re.I),
    "PTI": re.compile(r"\bPTI\b|(?i:\bpress trust of india\b)"),
    "Jiji": re.compile(r"\bjiji press\b", re.I),
    "EFE": re.compile(r"\bEFE\b|(?i:\bagencia efe\b)"),
    "PA Media": re.compile(r"\bPA Media\b|\bPress Association\b", re.I),
}
BYLINE = re.compile(r"(?:^|[ _-])(?:by-?line|author|authors|agency|credit|credits|article-source|story-source)(?:$|[ _-])", re.I)
ATTRIBUTION = re.compile(r"\b(?:reporting by|additional reporting|with (?:files|input|reporting|material) from|"
                         r"distributed by|provided by|published by|source\s*:|written by)", re.I)


def credit_names(value):
    # Inspect only the designated fields of the article, not related stories,
    # an arbitrary JSON-LD graph or an image caption.
    for item in value if isinstance(value, list) else [value]:
        if isinstance(item, dict):
            item = item.get("name")
        if isinstance(item, str):
            yield item[:600]


class Article(HTMLParser):
    def __init__(self, url=""):
        super().__init__(convert_charrefs=True)
        self.fed_release = bool(re.fullmatch(
            r"https://www\.federalreserve\.gov/newsevents/pressreleases/[a-z]+\d{8}[a-z0-9]+\.htm", url))
        self.stack, self.p, self.h, self.jsonld = [], None, None, None
        self.heading, self.canonical, self.dates, self.lines = "", "", [], []
        self.visible, self.restricted, self.og_heading = [], False, ""
        self.heading_start, self.heading_end = None, None
        self.date_label, self.visible_dates = None, []
        self.modified_depth, self.modified_labels = None, set()
        self.credits, self.credit_depth, self.credit_parts = [], None, []

    def ignore_tag(self, tag):
        return tag in IGNORE

    def handle_starttag(self, tag, attrs):
        a = {k: v or "" for k, v in attrs}
        name = (a.get("name") or a.get("property") or a.get("itemprop") or "").lower()
        content = a.get("content", "")
        # An edit to an older report is not a new publication. A generic
        # timestamp class is frequently used on both clocks in a masthead.
        modified = self.modified_depth is not None or bool(MODIFICATION.search(
            " ".join(a.get(k, "") for k in ("name", "property", "itemprop", "id", "class", "aria-label"))))
        if tag == "meta":
            if name in ("author", "article:author", "byl", "byline", "parsely-author", "dc.creator", "creator"):
                self.credits.append(content[:600])
            if name == "og:title":
                self.og_heading = tidy(content)[:300]
            if (name in ("robots", "googlebot", BOT.lower()) and NO_USE.search(content)) or (
                    name in ("tdm-reservation", "tdm:reservation") and content == "1") or (
                    name == "isaccessibleforfree" and content.lower() == "false"):
                self.restricted = True
            if not modified and name in ("article:published_time", "datepublished", "parsely-pub-date", "publication_date", "publicationdate", "date_published", "dcterms.issued", "citation_publication_date", "reldate"):
                self.dates.append(content)
        if tag == "link" and "canonical" in a.get("rel", "").lower().split():
            self.canonical = a.get("href", "")
        if not modified and tag == "time" and ("pubdate" in a or name == "datepublished"):
            self.dates.append(a.get("datetime"))
        if tag == "script" and a.get("type", "").lower() == "application/ld+json":
            self.jsonld = []
        if tag in VOID:
            if tag == "br" and self.p is not None:
                self.p.append(" ")
            return
        markers = " ".join([a.get("id", ""), a.get("class", ""), a.get("role", "")])
        skip = bool((self.stack and self.stack[-1][1]) or self.ignore_tag(tag) or "hidden" in a or
                    a.get("aria-hidden") == "true" or JUNK.search(markers) or
                    re.search(r"(?:display\s*:\s*none|visibility\s*:\s*hidden)", a.get("style", ""), re.I))
        if len(self.stack) > 180:
            raise Hold("layout")
        article_body = (a.get("itemprop", "").lower() == "articlebody" or
                        (self.fed_release and a.get("id") == "article") or
                        re.search(r"(?:^| )(?:sf-detail-body|article-body|article__body|post-content|story-body|entry-content)(?:$| )", markers, re.I))
        rank = 2 if tag == "article" or article_body else 1 if tag == "main" or a.get("role") == "main" else 0
        self.stack.append((tag, skip, rank))
        if modified and self.modified_depth is None and tag in ("span", "div", "time", "small", "p"):
            self.modified_depth = len(self.stack)
            # A nested dateModified must also disqualify its wrapping timestamp.
            self.date_label = None
        if (self.credit_depth is None and tag not in ("script","style","template","figure","nav") and
                not any(t in ("aside","figure","nav","template","script","style","noscript")
                        or (hidden and t != "header") for t, hidden, _ in self.stack[:-1]) and
                (BYLINE.search(markers) or name == "author" or "author" in a.get("rel","").lower().split()
                 or (tag == "header" and any(t == "article" for t, _, _ in self.stack)))):
            # A masthead may be excluded from article text but still contain
            # its attribution. Never add this information to body passages.
            self.credit_depth, self.credit_parts = len(self.stack), []
        if (not skip and not modified and tag in ("span", "div", "time") and
                re.search(r"(?:^| )(?:timestamp|published-date|date-published|publication-date|article-date|published|pub-date)(?:$| )", markers, re.I)):
            stamp = a.get("datetime") if tag == "time" else None
            self.date_label = (len(self.stack), [], stamp)
        if not skip and tag == "p":
            self.p = []
        if not skip and not self.heading and (tag == "h1" or (self.fed_release and tag == "h3")):
            self.h = []
            self.heading_start = len(self.visible)

    def handle_data(self, s):
        if self.jsonld is not None:
            self.jsonld.append(s)
        if self.credit_depth and len(self.credit_parts) < 80 and not any(
                t in ("script","style","template","figure","nav") for t, _, _ in self.stack):
            self.credit_parts.append(s[:300])
        if self.stack and self.stack[-1][1]:
            return
        if self.date_label:
            self.date_label[1].append(s)
        if self.p is not None:
            self.p.append(s)
        if self.h is not None:
            self.h.append(s)
        if self.modified_depth is not None:
            self.modified_labels.add(len(self.visible))
        self.visible.append(s)

    def handle_endtag(self, tag):
        if tag == "script" and self.jsonld is not None:
            block = "".join(self.jsonld)
            if re.search(r'"isAccessibleForFree"\s*:\s*"?false', block, re.I):
                self.restricted = True
            try:
                entries = json.loads(block)
                for item in entries if isinstance(entries, list) else [entries]:
                    if isinstance(item, dict):
                        for node in [item] + (item.get("@graph") if isinstance(item.get("@graph"), list) else []):
                            if isinstance(node, dict) and re.search("article|report|posting|pressrelease", str(node.get("@type")), re.I):
                                self.dates.append(node.get("datePublished"))
                                for field in ("author","creator","provider","sourceOrganization","creditText","contributor"):
                                    self.credits.extend(credit_names(node.get(field)))
            except (ValueError, RecursionError):
                pass
            self.jsonld = None
        if tag in ("h1", "h3") and self.h is not None:
            self.heading = tidy("".join(self.h))[:300]
            self.heading_end = len(self.visible)
            self.h = None
        if tag == "p" and self.p is not None:
            s = tidy("".join(self.p))
            if 45 <= len(s) <= 1100 and not re.search(r"https?://|www\.|\b(?:sign up|newsletter|cookies|advertisement|copyright)\b", s, re.I):
                priority = max((rank for _, _, rank in self.stack), default=0)
                self.lines.append((priority, s))
            self.p = None
        for i in range(len(self.stack)-1, -1, -1):
            if self.stack[i][0] == tag:
                if self.modified_depth is not None and self.modified_depth >= i+1:
                    self.modified_depth = None
                if self.credit_depth and self.credit_depth >= i+1:
                    self.credits.append(tidy(" ".join(self.credit_parts)))
                    self.credit_depth, self.credit_parts = None, []
                if self.date_label and self.date_label[0] >= i+1:
                    label = tidy("".join(self.date_label[1]))
                    if self.date_label[2] and not MODIFICATION.search(label):
                        self.visible_dates.append(self.date_label[2])
                    for fmt in ("%d %B %Y", "%B %d, %Y", "%b %d, %Y", "%d %b %Y", "%Y-%m-%d"):
                        try:
                            day = dt.datetime.strptime(label, fmt).date().isoformat()
                            # A local display of the same instant must not
                            # erase its eligible UTC day at midnight.
                            if day not in dates_for(self.date_label[2]):
                                self.visible_dates.append(day)
                            break
                        except ValueError:
                            continue
                    self.date_label = None
                del self.stack[i:]
                break


ISSUER_PATHS = (
    "https://www.sec.gov/newsroom/press-releases/",
    "https://www150.statcan.gc.ca/n1/daily-quotidien/",
    "https://www.jpl.nasa.gov/news/",
    "https://www.ecb.europa.eu/press/pr/",
)


def issuer_dateline(url, doc):
    """Recognize visible release datelines next to the title on specific issuer pages."""
    if not doc.heading or not (doc.fed_release or url.startswith(ISSUER_PATHS)):
        return None
    # Look at separate visible labels, never a date embedded in a sentence,
    # inferred from a URL, or supplied by an XML feed.
    def datelines(start, end):
        return [s for i, s in enumerate(doc.visible[start:end], start) if i not in doc.modified_labels]
    labels = datelines(doc.heading_end, doc.heading_end+40)
    after = [s for text in labels if (s := tidy(text))][:11]
    if not after:
        return None
    if doc.fed_release:
        before = datelines(max(0, doc.heading_start-6), doc.heading_start)
        previous = next((tidy(s) for s in reversed(before) if s.strip()), "")
        match = re.fullmatch(r"([A-Za-z]+ \d{1,2}, \d{4})", previous)
    elif url.startswith("https://www.sec.gov/newsroom/press-releases/"):
        match = re.match(r"For Immediate Release \d{4}-\d+ Washington D\.C\., ([A-Za-z]+\.? \d{1,2}, \d{4}) [—–-]",
                         " ".join(after))
    elif url.startswith("https://www150.statcan.gc.ca/n1/daily-quotidien/"):
        match = re.search(r"(?:^|\n)Released:\s*(\d{4}-\d\d-\d\d)(?:\n|$)", "\n".join(after))
    elif url.startswith("https://www.jpl.nasa.gov/news/"):
        match = re.fullmatch(r"([A-Za-z]+\.? \d{1,2}, \d{4})", after[0])
    elif url.startswith("https://www.ecb.europa.eu/press/pr/"):
        match = re.fullmatch(r"(\d{1,2} [A-Za-z]+ \d{4})", after[0])
    else:
        return None
    if match:
        for fmt in ("%Y-%m-%d", "%d %B %Y", "%b %d, %Y", "%B %d, %Y"):
            try:
                return dt.datetime.strptime(match[1].replace(".", ""), fmt).date().isoformat()
            except ValueError:
                continue
    return None


def extract(html, url, date, *, as_of=None):
    doc = Article(url)
    doc.feed(html)
    doc.close()
    if doc.restricted or GATED.search(tidy(" ".join(doc.visible))):
        raise Hold("restricted")
    if doc.canonical:
        a, b = urlsplit(url), urlsplit(urljoin(url, doc.canonical))
        if (a.scheme, a.netloc, a.path, a.query) != (b.scheme, b.netloc, b.path, b.query):
            raise Hold("canonical_mismatch")
    dates = [v for raw in doc.dates if (v := dates_for(raw))]
    if not dates:
        dates = [v for raw in doc.visible_dates if (v := dates_for(raw))]
    if issued := issuer_dateline(url, doc):
        dates.append({issued})
    # Discovery obtains publication dates from the publisher. Never infer a
    # date from a URL, section timestamp, a model or the current time.
    if as_of is not None:
        if not dates:
            raise Hold("metadata")
        common = set.intersection(*dates)
        if not common:
            raise Hold("date_mismatch")
        eligible = [d for d in common if 0 <= (as_of.date() - dt.date.fromisoformat(d)).days <= 4]
        if not eligible:
            raise Hold("outside_window")
        for value in doc.dates + doc.visible_dates:
            if dates_for(value):
                moment = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
                if moment.tzinfo and moment > as_of:
                    raise Hold("outside_window")
        # Prefer the calendar date printed by the issuer when both its local
        # day and the UTC day agree with all available timestamps.
        date = next((raw[:10] for raw in doc.dates + doc.visible_dates
                     if dates_for(raw) and raw[:10] in eligible), max(eligible))
    if dates and any(date not in options for options in dates):
        raise Hold("date_mismatch")
    # Some outlets put the headline inside the presentation header.
    # The meta title can identify a headline for copy checks, never the article body.
    if not doc.heading:
        doc.heading = doc.og_heading
    if not dates or not doc.heading:
        raise Hold("metadata")
    best = max((p for p, _ in doc.lines), default=0)
    lines = list(dict.fromkeys(s for p, s in doc.lines if p == best))
    if not best or len(lines) < 2 or sum(map(len, lines)) < 200:
        raise Hold("layout")
    # The review uses a bounded portion of visible text only. No JSON-LD
    # articleBody, descriptions, hidden text, links or images are returned.
    lines = [s if len(s) <= 650 else s[:649].rsplit(" ", 1)[0] + "…" for s in lines[:12]]
    if any(len(s) < 45 for s in lines) or sum(map(len, lines)) < 200:
        raise Hold("layout")
    row = {"url": url, "status": "read", "date": date, "heading": doc.heading, "lines": lines}
    # Preserve wire credits for both discovery and exact-URL review.
    # A short credit at the end is often omitted from the longer
    # editorial paragraphs. Look for it before throwing the rest away.
    credit_text = tidy(" ".join([
        " ".join(doc.visible)[:1800], lines[0], *doc.credits,
        *(s for s in doc.visible if len(s.strip()) <= 100 or ATTRIBUTION.search(s)),
        *(m[1] for s in doc.visible if (m := re.search(r"\(([^()]{2,36})\)\s*[.]?\s*$", s[-80:])))
    ]))
    row["wires"] = sorted(label for label, pattern in AGENCIES.items() if pattern.search(credit_text))
    return row


def read_group(group):
    host = group[0][1].hostname
    try:
        robots = get(host, "/robots.txt", True)
    except Hold as e:
        return [{"url": job["url"], "status": e.args[0] if e.args[0] == "access_denied" else "robots_unknown"} for job, _ in group]
    except Exception:
        return [{"url": job["url"], "status": "robots_unknown"} for job, _ in group]
    result = []
    stop_host = False
    for job, u in group:
        try:
            if stop_host:
                raise Hold("access_denied")
            path = u.path + ("?" + u.query if u.query else "")
            time.sleep(robots_delay(robots, path))
            result.append(extract(get(host, path), job["url"], job["date"]))
        except Hold as e:
            stop_host |= e.args[0] == "access_denied"
            result.append({"url": job["url"], "status": e.args[0]})
        except (UnicodeError, ValueError, http.client.HTTPException, OSError):
            result.append({"url": job["url"], "status": "network"})
    return result


def review_pages(data):
    jobs, hosts = data["jobs"], data["domains"]
    # An empty intersection with the allowlist must reject every job via
    # checked_url before constructing a network worker.
    if not 0 < len(jobs) <= 32 or not isinstance(hosts, list) or len(hosts) > 100:
        raise ValueError("Invalid batch size")
    grouped, result = {}, []
    for job in jobs:
        try:
            u = checked_url(job["url"], hosts)
            grouped.setdefault(u.hostname, []).append((job, u))
        except (ValueError, Hold):
            result.append({"url": job["url"], "status": "unsafe_url"})
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for group in pool.map(read_group, grouped.values()):
            result.extend(group)
    return result


if __name__ == "__main__":
    try:
        request = json.loads(sys.stdin.buffer.read(128_000).decode("utf-8"))
        sys.stdout.write(json.dumps(review_pages(request), ensure_ascii=True))
    except Exception:
        sys.exit("Source retrieval could not be completed.")
