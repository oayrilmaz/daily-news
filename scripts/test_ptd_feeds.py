"""Offline issuer-feed and dateline tests. All HTTP responses are synthetic."""
import datetime as dt
from email.message import Message
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location("discover", Path(__file__).with_name("ptd_discover.py"))
d = importlib.util.module_from_spec(spec)
spec.loader.exec_module(d)
r, feeds = d.r, d.feeds
NOW = dt.datetime.fromisoformat("2026-12-25T18:00:00+00:00")
RSS = "https://www.federalreserve.gov/feeds/press_all.xml"
ATOM = "https://www150.statcan.gc.ca/n1/rss/dai-quo/25-eng.atom"
FED = "https://www.federalreserve.gov/newsevents/pressreleases/test20261223a.htm"
CAN = "https://www150.statcan.gc.ca/n1/daily-quotidien/261223/dq261223a-eng.htm"
HEAD = "Pilot cities join a regional energy trial"
BODY = ("<p>The demonstration involves three cities with distinct geographic features and different types of transmission networks.</p>"
        "<p>Participants in the project are expected to share detailed operational figures with the research team during the first quarter.</p>")
ITEM = (f"<item><link>{FED}</link><title>{HEAD}</title><pubDate>Wed, 23 Dec 2026 12:00:00 GMT</pubDate>"
        "<description>Not a substitute for a publisher page.</description></item>")


def rss(item):
    return feeds.leads(f'<rss version="2.0"><channel>{item}</channel></rss>',
                       RSS, ["federalreserve.gov", "sec.gov"], NOW, d.address)


class Feeds(unittest.TestCase):
    def test_rss_title_and_link_only(self):
        self.assertEqual(rss(ITEM * 2), {FED: HEAD})
        self.assertEqual(rss(ITEM.replace(FED, "/newsevents/pressreleases/test20261223a.htm")), {FED: HEAD})
        self.assertEqual(len(rss("".join(ITEM.replace("test20", f"test{i}20") for i in range(80)))), 50)
        for link in ("https://www.sec.gov/newsroom/press-releases/example", FED + "?auth=hello",
                     "//www.federalreserve.gov/path/example", FED.replace("https:", "http:"),
                     "https://www.federalreserve.gov/private/%2e%2e/test", FED + ".pdf", RSS):
            self.assertEqual(rss(ITEM.replace(FED, link)), {})
        self.assertEqual(rss(ITEM.replace("link>", "guid>")), {})

    def test_atom_uses_alternate_link_and_published_date(self):
        xml = (f'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>{HEAD}</title>'
               f'<link href="{ATOM}" rel="self"/><link href="{CAN}" rel="alternate"/>'
               '<published>2026-12-23T10:00:00-05:00</published><updated>2026-12-25T09:00:00Z</updated>'
               '<summary>Unverified news.</summary></entry></feed>')
        def parse(body):
            return feeds.leads(body, ATOM, ["www150.statcan.gc.ca"], NOW, d.address)
        self.assertEqual(parse(xml), {CAN: HEAD})
        self.assertEqual(parse(xml.replace("2026-12-23", "2026-12-19")), {})
        self.assertEqual(parse(xml.replace('rel="alternate"', 'rel="enclosure"')), {})
        self.assertEqual(parse(xml.replace('rel="self"', 'rel="alternate"')), {})

    def test_rejects_undated_old_and_future_metadata(self):
        for stamp in ("", "unknown", "Wed, 23 Dec 2026 02:00:00", "Sun, 20 Dec 2026 23:59:59 GMT",
                      "2026-12-25T18:00:01+00:00", "2026-12-25T17:30:00-01:00", "2026-13-33T00:00:00Z"):
            self.assertEqual(rss(ITEM.replace("Wed, 23 Dec 2026 12:00:00 GMT", stamp)), {})
        self.assertEqual(rss(ITEM.replace("pubDate>", "description>")), {})

    def test_xml_limits(self):
        for xml in ("<!DOCTYPE rss SYSTEM 'https://example.invalid/a'><rss/>", "<!ENTITY secret 'value'>",
                    "<rss>", "\x00", "<html/>", "<rss version='0.9'><channel/></rss>",
                    '<rss xml:base="https://example.invalid/"><channel/></rss>', "x"*1_000_001):
            with self.assertRaises(ValueError):
                feeds.leads(xml, RSS, ["federalreserve.gov"], NOW, d.address)
        with self.assertRaises(ValueError):
            feeds.leads("<rss><channel/></rss>", RSS + ".other", ["federalreserve.gov"], NOW, d.address)

    def test_http_mime_size_and_publisher_restrictions(self):
        with patch.object(r, "PublicHTTPS") as http:
            response = Mock(status=200, headers=Message())
            http.return_value.getresponse.return_value = response
            response.headers["Content-Type"] = "application/rss+xml"
            response.read.return_value = b"<rss/>"
            def read(feed=True):
                return r.get("www.federalreserve.gov", "/feeds/press_all.xml", feed=feed)
            self.assertEqual(read(), "<rss/>")
            response.read.assert_called_once_with(r.MAX_FEED + 1)
            with self.assertRaisesRegex(r.Hold, "not_html"):
                read(False)
            response.read.return_value = b"x" * (r.MAX_FEED + 1)
            with self.assertRaisesRegex(r.Hold, "too_large"):
                read()
            response.headers["X-Robots-Tag"] = "noai"
            with self.assertRaisesRegex(r.Hold, "restricted"):
                read()
            response.status = 302
            with self.assertRaisesRegex(r.Hold, "redirect"):
                read()

    def test_issuer_dates_are_from_the_article_and_must_agree(self):
        title = f"<h1>{HEAD}</h1>"
        for url, header in (
                (FED, f'<div id="article"><p>December 23, 2026</p><h3>{HEAD}</h3>'),
                (CAN, title + "<p>Released: 2026-12-23</p>"),
                ("https://www.sec.gov/newsroom/press-releases/example",
                 title + "<div>For Immediate Release 2026-138 Washington D.C., Dec. 23, 2026 —</div>"),
                ("https://www.ecb.europa.eu/press/pr/date/2026/example.en.html", title + "<p>23 December 2026</p>"),
                ("https://www.jpl.nasa.gov/news/new-initiative/", title + "<span>Dec. 23, 2026</span>")):
            with self.subTest(url=url):
                page = "<main>" + header + BODY + "</main>"
                row = r.extract(page, url, None, as_of=NOW)
                self.assertEqual((row["date"], len(row["lines"])), ("2026-12-23", 2))
                with self.assertRaisesRegex(r.Hold, "date_mismatch"):
                    r.extract('<meta name="datepublished" content="2026-12-24">' + page, url, None, as_of=NOW)
                with self.assertRaisesRegex(r.Hold, "metadata"):
                    r.extract(page, "https://example.org/news/item", None, as_of=NOW)

    def test_visible_publication_timestamp_across_time_zones(self):
        def article(stamp, label):
            html = (f'<main><h1>{HEAD}</h1><time class="published" datetime="{stamp}">'
                    f'{label}</time>{BODY}</main>')
            return r.extract(html, "https://example.org/news/item", None, as_of=NOW)
        with self.assertRaisesRegex(r.Hold, "outside_window"):
            article("2026-12-25T23:59:00+00:00", "25 December 2026")
        with self.assertRaisesRegex(r.Hold, "outside_window"):
            article("2026-12-25T16:30:00-03:00", "25 December 2026")
        self.assertEqual(article("2026-12-26T02:00:00+11:00", "26 December 2026")["date"], "2026-12-25")
        with self.assertRaisesRegex(r.Hold, "date_mismatch"):
            article("2026-12-26T02:00:00+11:00", "24 December 2026")

    def test_never_infer_publication_from_url_feed_or_body(self):
        self.assertEqual(rss(ITEM), {FED: HEAD})
        for label in ("", "<span hidden>December 23, 2026</span>", "<p>Last update December 23, 2026</p>"):
            with self.assertRaisesRegex(r.Hold, "metadata"):
                r.extract(f"<main>{label}<h1>{HEAD}</h1>{BODY}</main>", FED, None, as_of=NOW)
        with self.assertRaisesRegex(r.Hold, "metadata"):
            r.extract(f"<main><h1>{HEAD}</h1><p>Dec. 23, 2026 was a public holiday.</p>{BODY}</main>",
                      "https://www.jpl.nasa.gov/news/new-initiative/", None, as_of=NOW)


if __name__ == "__main__":
    with patch.object(r.socket, "getaddrinfo", side_effect=AssertionError("Network forbidden")), \
            patch.object(r.socket, "socket", side_effect=AssertionError("Network forbidden")):
        unittest.main()
