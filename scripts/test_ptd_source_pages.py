"""Offline tests. Publisher requests and DNS are disabled for the whole suite."""
import contextlib
from email.message import Message
import importlib.util
import io
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("reader", Path(__file__).with_name("ptd_source_pages.py"))
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)
URL = "https://www.bbc.com/news/fixture-library"
DAY = "2026-12-19"
JOB = {"url": URL, "date": DAY}
META = '<meta property="article:published_time" content="2026-12-19T12:00:00Z">'
PAGE = f"""<!doctype html><html><head>
{META}<link rel="canonical" href="{URL}"></head><body>
<header><p>A promotional message displayed in the masthead of the site is unrelated to this article.</p></header>
<main><article><h1>Lyon opens its new reading room</h1>
<script>alert('sensitive script material');</script>
<p hidden>Hidden text does not form part of the visible description of a building or any story.</p>
<p>Saturday was opening day for Lyon's public <b>library</b>, where readers could discover fiction &amp; science books.</p>
<p>A crowd of families gathered outside the main doors just before the first book loans began. The ground floor is a quiet study area.</p>
<aside><p>Other news that was also displayed on the same webpage must be excluded from the report.</p></aside>
<div class="related"><p>This is the text of a related article which contains no support for the claims made.</p></div>
</article></main></body></html>"""


class Response:
    def __init__(self, status=200, body=b"hello", content="text/html", extra=None):
        self.headers = Message()
        self.headers["Content-Type"] = content
        for k, v in (extra or {}).items():
            self.headers[k] = v
        self.status = status
        self._body = io.BytesIO(body)

    def read(self, count):
        return self._body.read(count)


class ReaderTests(unittest.TestCase):
    def test_public_body(self):
        info = r.extract(PAGE, URL, DAY)
        self.assertEqual(info["date"], DAY)
        self.assertEqual(info["url"], URL)
        self.assertEqual(len(info["lines"]), 2)
        self.assertIn("public library", info["lines"][0])
        self.assertIn("fiction & science", info["lines"][0])
        self.assertEqual(set(info), {"status", "url", "heading", "lines", "date"})

    def test_canonical_identity(self):
        with self.assertRaisesRegex(r.Hold, "canonical_mismatch"):
            r.extract(PAGE.replace(URL, URL+"-old"), URL, DAY)
        self.assertEqual(r.extract(PAGE.replace(URL, "/news/fixture-library"), URL, DAY)["status"], "read")

    def test_dated_article_without_standard_main_tags(self):
        other = PAGE.replace(META,'<meta property="og:title" content="Example">').replace("<main>",'<div class="sf-detail-body"><span class="timestamp">19 December 2026</span>').replace("</main>","</div>").replace("<article>","").replace("</article>","")
        other = other.replace("<h1>Lyon opens its new reading room</h1>", "")
        info = r.extract(other, URL, DAY)
        self.assertEqual(info["heading"], "Example")
        self.assertEqual(len(info["lines"]),2)
        with self.assertRaisesRegex(r.Hold, "date_mismatch"):
            r.extract(other, URL, "2026-12-18")

    def test_publication_date(self):
        with self.assertRaisesRegex(r.Hold, "date_mismatch"):
            r.extract(PAGE, URL, "2026-12-18")
        with self.assertRaisesRegex(r.Hold, "metadata"):
            r.extract(PAGE.replace(META, ""), URL, DAY)
        jsonld = '<script type="application/ld+json">{"@graph":[{"@type":"NewsArticle","datePublished":"2026-12-18T22:00:00-05:00"}]}</script>'
        self.assertEqual(r.extract(PAGE.replace(META, jsonld), URL, DAY)["status"], "read")
        self.assertEqual(r.dates_for("2026-02-30"), set())

    def test_no_hidden_or_paywalled_text(self):
        for extra in ['<meta name="robots" content="nosnippet">', '<meta name="tdm-reservation" content="1">',
                      '<p>Subscribe now to continue reading</p>', '<h3>Verify you are human</h3>',
                      '<script type="application/ld+json">{"isAccessibleForFree":false}</script>']:
            with self.assertRaisesRegex(r.Hold, "restricted"):
                r.extract(PAGE.replace("<main>", "<main>"+extra), URL, DAY)

    def test_empty_html_never_passes(self):
        with self.assertRaisesRegex(r.Hold, "layout"):
            r.extract("<html>"+META+"<article><h1>News</h1><p>Sign up!</p></article></html>", URL, DAY)
        with self.assertRaisesRegex(r.Hold, "layout"):
            r.extract(PAGE.replace("<article>", '<article style="display:none"><h1>News</h1>').replace("<main>", "<main><h1>News</h1>"), URL, DAY)

    def test_robots(self):
        for rule in ["Disallow: /news", "Disallow: /n*ibrary$", "Disallow: /news/%66ixture",
                     "Disallow: /*?paywall", "Crawl-delay: 60", "Content-Signal: ai-input=no"]:
            with self.assertRaises(r.Hold):
                r.robots_delay("User-agent: *\n"+rule, "/news/fixture-library?paywall")
        with self.assertRaisesRegex(r.Hold, "robots_denied"):
            r.robots_delay("User-agent: Example\nUser-agent: PTDTodayEvidence\nDisallow: /", "/page")
        self.assertEqual(r.robots_delay("User-agent: *\nDisallow: /admin/\nCrawl-delay: 2", "/news"), 2)
        self.assertGreater(r.robots_delay("User-agent: *\nDisallow:", "/news"), 0)

    def test_addresses(self):
        for ip in ["0.0.0.0", "127.0.0.1", "192.168.0.1", "169.254.169.254", "::1",
                   "::ffff:127.0.0.1", "fe80::1", "224.1.1.1", "2001:db8::1"]:
            with patch.object(r.socket,"getaddrinfo",return_value=[(2,1,6,"",(ip,443))]):
                with self.assertRaisesRegex(r.Hold, "unsafe_address"):
                    r.addresses("www.bbc.com")
        with patch.object(r.socket,"getaddrinfo",return_value=[(2,1,6,"",("8.8.8.8",443))]):
            self.assertEqual(r.addresses("www.bbc.com")[-1],("8.8.8.8",443))

    def test_safe_urls(self):
        for url in ["https://bbc.com.evil.invalid/a","https://bbc.com:8010/a","https://private.bbc.com/news",
                    "http://bbc.com/news", "https://user@bbc.com/news", "https://bbc.com//evil",
                    "https://bbc.com/%2e%2e/secret","https://bbc.com/a?token=X","https://bbc.com/a%0A",
                    "https://127.0.0.1/news", "https://bbc.com/login%2fetc", "https://bbc.com/a#other"]:
            with self.assertRaises(r.Hold):
                r.checked_url(url, ["bbc.com"])
        self.assertEqual(r.checked_url(URL,["bbc.com"]).hostname,"www.bbc.com")

    def test_http_does_not_follow_redirects_or_consume_denials(self):
        with patch.object(r, "PublicHTTPS") as fake:
            conn = fake.return_value
            for code, failure in [(301,"redirect"),(302,"redirect"),(403,"access_denied"),(404,"missing_page"),(429,"access_denied"),(501,"network")]:
                conn.getresponse.return_value=Response(status=code)
                with self.assertRaisesRegex(r.Hold, failure):
                    r.get("www.bbc.com", "/news")
            self.assertEqual(conn.request.call_count,6)
            self.assertEqual(conn.close.call_count,6)
            for call in conn.request.call_args_list:
                self.assertEqual(set(call.kwargs["headers"]),{"Accept-Encoding","User-Agent","Accept","Connection"})

    def test_http_limits(self):
        with patch.object(r,"PublicHTTPS") as fake:
            conn=fake.return_value
            for response, failure in [
                    (Response(extra={"X-Robots-Tag":"noai"}),"restricted"),
                    (Response(content="application/octet-stream"),"not_html"),
                    (Response(extra={"TDM-Reservation":"1"}),"restricted"),
                    (Response(body=b"A"*(r.MAX_HTML+1)),"too_large"),
                    (Response(extra={"Content-Encoding":"gzip"}),"encoding")]:
                conn.getresponse.return_value=response
                with self.assertRaisesRegex(r.Hold,failure):
                    r.get("www.bbc.com","/news")

    def test_forbidden_or_unknown_robots_prevents_get(self):
        for answer in [r.Hold("access_denied"),r.Hold("network"),"User-agent: *\nDisallow: /news"]:
            with patch.object(r,"get",side_effect=[answer]) as get:
                result=r.review_pages({"domains":["bbc.com"],"jobs":[JOB]})
                self.assertNotEqual(result[0]["status"],"read")
                self.assertEqual(get.call_count,1)
                self.assertEqual(get.call_args.args[1],"/robots.txt")

    def test_one_check_per_source(self):
        calls=[]
        def get(host, path, robots=False):
            calls.append((host,path))
            return "" if robots else PAGE.replace(URL,"https://"+host+path)
        with patch.object(r,"get",side_effect=get),patch.object(r.time,"sleep"):
            jobs=[JOB,{**JOB,"url":URL+"-2"},{**JOB,"url":"https://www.france24.com/en/example"}]
            res=r.review_pages({"domains":["bbc.com","france24.com"],"jobs":jobs})
        self.assertEqual({x["url"] for x in res if x["status"]=="read"},{j["url"] for j in jobs})
        self.assertEqual(len(calls),5)
        self.assertEqual(sum(p=="/robots.txt" for _,p in calls),2)

    def test_rate_limiting(self):
        with patch.object(r,"get",side_effect=["",r.Hold("access_denied")]) as get,patch.object(r.time,"sleep"):
            rows=r.review_pages({"domains":["bbc.com"],"jobs":[JOB,{**JOB,"url":URL+"-2"}]})
            self.assertEqual([x["status"] for x in rows],["access_denied","access_denied"])
            self.assertEqual(get.call_count,2)


if __name__=="__main__":
    with contextlib.ExitStack() as stack:
        for name in ("getaddrinfo","create_connection","socket"):
            stack.enter_context(patch.object(r.socket,name,side_effect=AssertionError("Network forbidden in tests")))
        summary=unittest.main(exit=False)
        if not summary.result.wasSuccessful():
            raise SystemExit(1)
        print(summary.result.testsRun, "page fixtures passed")
