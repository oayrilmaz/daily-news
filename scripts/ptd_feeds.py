"""Fixed issuer feeds for discovery. Only same-host links and titles leave here.

A feed timestamp can rule out a lead but cannot date a source or an event.
Every linked page still goes through the regular robots and article reader.
"""
import datetime as dt
from email.utils import parsedate_to_datetime
import re
from xml.etree import ElementTree as ET

# Issuer directories: /feeds/feeds.htm (Fed), /about/rss-feeds (SEC),
# /home/html/rss.en.html (ECB), /rss/ (JPL), www.statcan.gc.ca/en/sc/rss.
FEEDS = frozenset({
    "https://www.federalreserve.gov/feeds/press_all.xml",
    "https://www.sec.gov/news/pressreleases.rss",
    "https://www.ecb.europa.eu/rss/press.html",
    "https://www.ecb.europa.eu/rss/statpress.html",
    "https://www.jpl.nasa.gov/feeds/news/",
    *(f"https://www150.statcan.gc.ca/n1/rss/dai-quo/{n}-eng.atom" for n in (12, 14, 18, 25)),
})
ATOM = "{http://www.w3.org/2005/Atom}"
DC_DATE = "{http://purl.org/dc/elements/1.1/}date"


def _recent(raw, now):
    if not raw or len(raw) > 80:
        return False
    try:
        if re.match(r"^\d{4}-\d{2}-\d{2}T", raw):
            stamp = dt.datetime.fromisoformat(raw.replace("Z", "+00:00"))
        else:
            stamp = parsedate_to_datetime(raw)
        if stamp.tzinfo is None or stamp > now:
            return False
        return (now.date() - stamp.astimezone(dt.timezone.utc).date()).days <= 4
    except (ValueError, TypeError, OverflowError):
        return False


def leads(xml, base, hosts, now, address):
    """Parse only RSS 2.0 items or Atom entries. No HTML, GUID or summary fallback."""
    if (base not in FEEDS or now.tzinfo is None or not isinstance(xml, str)
            or len(xml) > 1_000_000 or re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b|\x00", xml, re.I)):
        raise ValueError("Invalid issuer feed")
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as error:
        raise ValueError("Malformed issuer feed") from error
    atom = root.tag == ATOM + "feed"
    if not atom and (root.tag != "rss" or root.get("version", "2.0") != "2.0" or len(root.findall("channel")) != 1):
        raise ValueError("Unsupported issuer feed")
    if any("{http://www.w3.org/XML/1998/namespace}base" in node.attrib for node in root.iter()):
        raise ValueError("Cannot rebase issuer links")
    entries = root.findall(ATOM + "entry" if atom else "channel/item")
    now = now.astimezone(dt.timezone.utc)
    found = {}
    for item in entries[:150]:
        if atom:
            dates = item.findall(ATOM + "published") or item.findall(ATOM + "updated")
            links = [link.get("href") for link in item.findall(ATOM + "link")
                     if link.get("rel", "alternate") == "alternate"
                     and link.get("type", "text/html") in ("text/html", "application/xhtml+xml")]
        else:
            dates = item.findall("pubDate") or item.findall(DC_DATE)
            links = [link.text for link in item.findall("link")]
        if len(dates) != 1 or not _recent((dates[0].text or "").strip(), now):
            continue
        if len(links) != 1 or not links[0] or not links[0].strip().startswith(("https://", "/")):
            continue
        title = " ".join(item.findtext((ATOM if atom else "") + "title", "").split())
        if not 12 <= len(title) <= 380 or "<" in title or ">" in title:
            continue
        url = address(base, links[0].strip(), hosts)
        if url:
            found.setdefault(url, title[:200])
        if len(found) == 50:
            break
    return found
