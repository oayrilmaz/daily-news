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
    def test_wire_credits_beyond_first_visible_paragraphs(self):
        for fragment, agency in [
            ('<meta name="author" content="Reuters">', 'Reuters'),
            ('<meta name="author" content="Yonhap News Agency">', 'Yonhap'),
            ('<meta name="author" content="The Canadian Press">', 'Canadian Press'),
            ('<meta name="author" content="Press Trust of India">', 'PTI'),
            ('<meta name="author" content="Jiji Press">', 'Jiji'),
            ('<meta name="author" content="Agencia EFE">', 'EFE'),
            ('<meta name="author" content="PA Media">', 'PA Media'),
            ('<meta name="author" content="Australian Associated Press">', 'AAP'),
            ('<p>Source: AAP</p>', 'AAP'),
            ('<meta name="article:author" content="Associated Press">', 'AP'),
            ('<header><span class="byline">By Reuters</span></header>', 'Reuters'),
            ('<div class="article-byline">Reported by Agence France-Presse</div>', 'AFP'),
            ('<script type="application/ld+json">{"@type":"NewsArticle",'
             '"author":[{"name":"Reuters","@type":"Organization"}]}</script>', 'Reuters'),
            ('<p>Reporting by Reuters.</p>', 'Reuters')
        ]:
            with self.subTest(fragment=fragment):
                padding = '<div>' + 'Surrounding text. '*130 + '</div>'
                html = PAGE.replace('</article>',padding+fragment+'</article>')
                out = r.extract(html, URL, None, as_of=ANOW)
                self.assertEqual(out['wires'], [agency])
                self.assertEqual(out['lines'],r.extract(PAGE, URL, None, as_of=ANOW)['lines'])
                self.assertNotIn('credits',out)

    def test_arbitrary_metadata_is_not_an_attribution_or_evidence(self):
        html = PAGE.replace('</article>', '<script type="application/ld+json">'
            '{"@type":"NewsArticle","description":"Reuters text","image":{"author":"AP"},'
            '"author":{"name":"Private fixture author"}}' + '</script></article>')
        out=r.extract(html,URL,None,as_of=ANOW)
        self.assertEqual(out['wires'],[])
        self.assertNotIn('Private fixture author',str(out))

    def test_public_body(self):
        info = r.extract(PAGE, URL, DAY)
        self.assertEqual(info["date"], DAY)
        self.assertEqual(info["url"], URL)
        self.assertEqual(len(info["lines"]), 2)
        self.assertIn("public library", info["lines"][0])
        self.assertIn("fiction & science", info["lines"][0])
        self.assertEqual(set(info), {"status", "url", "heading", "lines", "date", "wires"})
        self.assertEqual(info["wires"], [])
        syndicated = PAGE.replace("</article>", "<p>Reporting by Reuters.</p></article>")
        self.assertEqual(r.extract(syndicated, URL, DAY)["wires"], ["Reuters"])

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


import sys
import datetime as dt

dspec = importlib.util.spec_from_file_location("discover", Path(__file__).with_name("ptd_discover.py"))
d = importlib.util.module_from_spec(dspec)
dspec.loader.exec_module(d)

ANOW = dt.datetime.fromisoformat("2026-12-19T18:00:00+00:00")
FIXED_SECTIONS = ["https://apnews.com/sports", "https://www.aa.com.tr/en/world",
                  "https://www.dawn.com/world", "https://www.arabnews.com/world"]
REQUEST = {"now": ANOW.isoformat(), "sections": FIXED_SECTIONS,
           "domains": ["apnews.com", "aa.com.tr", "dawn.com", "arabnews.com"], "exclude": []}


def scenario(blocked=False):
    calls = []
    def fixture_get(host, path, robots=False):
        calls.append((host, path))
        if robots:
            return "User-agent: *\nDisallow: /private/"
        site = next(url for url in FIXED_SECTIONS if d.urlsplit(url).hostname == host)
        if path == d.urlsplit(site).path:
            return ('<main><a href="/article/library-saturday"><span>Lyon library opens reading room on Saturday</span></a>'
                    '<a href="https://unknown.example/story/lyon">Lyon library opens reading room on Saturday</a>'
                    '<a href="/private/library-saturday">Lyon opens a reading library for students on Saturday</a>'
                    '<a href="https://arbitrary.apnews.com/article/unsafe">An invalid library hyperlink in Lyon city</a></main>')
        if path != "/article/library-saturday":
            raise AssertionError("unexpected network path")
        if blocked or host == "apnews.com":
            raise d.r.Hold("restricted")
        if host == "www.dawn.com":
            raise d.r.Hold("access_denied")
        story = PAGE.replace(URL,"https://" + host + path)
        if host == "www.arabnews.com":
            story = f"""<html><head>{META}</head><body><main><h1>New library serves readers across Lyon</h1>
            <p>The city of Lyon marked Saturday with the inauguration of a new building devoted to public reading and book loans.</p>
            <p>Residents now have a place to read and borrow from the collection, with seating inside the library available during opening hours.</p>
            </main></body></html>"""
        return story
    with patch.object(d.r, "get", side_effect=fixture_get), patch.object(d.time, "sleep"):
        report = d.discover(REQUEST)
    return report, calls


class MatcherTests(unittest.TestCase):
    def test_concrete_short_subjects_but_not_shared_regional_dates_can_prompt_a_read(self):
        self.assertEqual(d.overlaps(["Tunis gas tax reduced again", "Tunis to cut tax on gas"]), [(0, 1)])
        self.assertFalse(d.overlaps(["Este viernes distintas escuelas fueron evacuadas, según fuentes",
                                     "Este viernes fueron hallados restos, según autoridades"]))

    def test_three_distinct_outlets_can_prioritize_but_not_create_a_match(self):
        titles = ["Bergen coastal turbine starts spinning", "Bergen increases coastal turbine capacity",
                  "Lisbon suspends riverside ferry operations", "Riverside ferry halted in Lisbon",
                  "Lisbon delays riverside ferry service"]
        original = d.overlaps(titles)
        self.assertEqual(original[0], (0, 1))
        self.assertEqual(d.overlaps(titles, outlets=list("abcdc")), original)
        ranked = d.overlaps(titles, outlets=list("abcde"))
        self.assertCountEqual(ranked, original)
        self.assertEqual(ranked[0], (2, 3))

    def test_shared_airport_background_is_not_a_second_report_about_added_flights(self):
        left = {"section":"a", "heading":"Airline adds flights to Dubai for holiday traffic",
                "lines":["An airline added flights to Dubai to handle holiday traffic.",
                         "The carrier allocated a larger plane to the route.",
                         "The terminal expansion in Dubai will bring more passengers through the airport next year."]}
        other = {"section":"b", "heading":"Dubai opens new airport terminal for passengers",
                 "lines":["Dubai has opened an airport terminal serving passengers.",
                          "The mayor cut a ribbon at the entrance.",
                          "The terminal expansion in Dubai is part of a plan to draw tourists."]}
        right = {"section":"c", "heading":"Dubai to see more flights as airline expands holiday schedule",
                 "lines":["The airline scheduled flights to Dubai as holiday travel picked up.",
                          "The carrier brought in a larger plane.",
                          "Passengers on the route will use a terminal at the airport."]}
        self.assertEqual(d.event_pairs([left, other, right]), [(0, 2)])
        self.assertEqual(d.event_pairs([right, other, left]), [(0, 2)])

    def test_eyewitness_opening_can_introduce_same_event_in_second_paragraph(self):
        left = {"section":"one", "heading":"Lisbon opens riverside tramway extension",
                "lines":["Lisbon opened a riverside tramway extension near the harbour on Tuesday."]}
        right = {"section":"two", "heading":"Commuters celebrate a shorter trip",
                 "lines":["Our reporters interviewed commuters on the platform.",
                          "The riverside tramway extension in Lisbon opened near the harbour on Tuesday."]}
        self.assertEqual(d.event_pairs([left, right]), [(0, 1)])
        self.assertEqual(d.event_pairs([right, left]), [(0, 1)])
        other = {**right, "lines":[right["lines"][0], "The mayor of Lisbon visited the harbour."]}
        self.assertFalse(d.event_pairs([left, other]))
        # The matching facts must occur together early, not in unrelated background.
        later = {**right, "lines":[right["lines"][0], "Bus drivers protested wages.", right["lines"][1]]}
        self.assertFalse(d.event_pairs([left, later]))

    def test_copied_opening_keeps_search_for_another_publisher_open(self):
        text = "The board in Lisbon opened a riverside tramway extension for passengers on Tuesday morning."
        first = {"section":"one", "heading":"Lisbon opens riverside tramway", "lines":[text]}
        second = {"section":"two", "heading":"New tramway extension in Lisbon", "lines":[text]}
        self.assertEqual(d.read_matches({0:first, 1:second}), ([(0, 1)], {}))
        second["lines"] = ["Passengers in Lisbon boarded trains on the riverside tramway extension on Tuesday."]
        self.assertEqual(d.read_matches({0:first, 1:second})[1], {0:{1}, 1:{0}})
        original = {**first, "section":"https://apnews.com/world-news"}
        credited = {**second, "section":FIXED_SECTIONS[2], "wires":["AP"]}
        self.assertEqual(d.read_matches({0:original, 1:credited}), ([(0, 1)], {}))

    def test_follow_up_leads_prioritize_distinct_reports_without_reusing_hosts_or_titles(self):
        page = {"section":FIXED_SECTIONS[0], "heading":"Lisbon opens riverside tramway",
                "lines":["Lisbon opened a riverside tramway extension near the harbour."]}
        direct = {"section":FIXED_SECTIONS[1], "heading":"Bristol opens downtown library",
                  "lines":["Our reporters saw Bristol open a downtown library expansion by the river."]}
        sites = [d.Publisher(url, REQUEST["domains"], 0) for url in FIXED_SECTIONS]
        labels = ["Lisbon launches riverside tramway extension", "Bristol expands downtown library",
                  "Passengers board Lisbon riverside tramway", "Bristol welcomes downtown library",
                  page["heading"], "Lisbon mayor asks Bristol about a stadium"]
        leads = [(sites[i], "", label) for i, label in zip([0, 1, 2, 3, 3, 2], labels)]
        hints = d.follow_up_index([page, direct])
        self.assertEqual(d.follow_up_seeds(leads, hints), [3, 2])
        self.assertEqual(d.follow_up_seeds(leads, {}), [])
        for previous in ([page]*145, [{**page, "lines":["x"*651]}], [{**page, "lines":[]}]):
            with self.assertRaises(ValueError):
                d.follow_up_index(previous)

    def test_same_action_in_different_verb_forms_needs_a_shared_subject(self):
        a = {"section":"one", "heading":"Lisbon suspends ferry crossings",
             "lines":["Lisbon suspended ferry traffic when fog covered the harbour."]}
        b = {"section":"two", "heading":"Ferries suspended in Lisbon",
             "lines":["Ferries in Lisbon are suspending operations until visibility improves."]}
        self.assertEqual(d.event_pairs([a,b]), [(0,1)])
        unrelated = {"section":"three", "heading":"Lisbon suspends bus operations",
                     "lines":["Lisbon suspended bus operations this morning after a strike."]}
        self.assertFalse(d.event_pairs([a,unrelated]))
        self.assertFalse(d.event_pairs([a,{**b,"section":"one"}]))

    def test_lead_update_can_find_a_distinct_detail_in_the_third_paragraph(self):
        labels = ["Residents seek better transport links", "Ferry suspended in Lisbon"]
        page = {"heading":labels[0], "lines":["Commuters waited on the pier.",
            "Replacement travel is being arranged.", "Lisbon suspended ferry crossings due to fog."]}
        self.assertFalse(d.overlaps(labels))
        self.assertEqual(d.overlaps(labels,{0:page}), [(0,1)])

    def test_scattered_background_mentions_do_not_combine_into_one_event(self):
        left = {"section":"one", "heading":"Glasgow terminal opens",
                "lines":["Glasgow opened the terminal.", "Ferries have more docking space.",
                         "The local council will review the budget.", "A downtown library will get funding."]}
        right = {"section":"two", "heading":"Glasgow terminal expansion proposed",
                 "lines":["Glasgow presented terminal designs.", "Airlines welcomed a longer runway.",
                          "The council will review the budget.", "A library downtown won funding."]}
        self.assertFalse(d.event_pairs([left,right]))

    def test_shared_people_and_announcement_verb_do_not_establish_same_event(self):
        left = {"section":"one", "heading":"Milan and Venice approve rail link",
                "lines":["Milan and Venice approved a railway extension in the morning."]}
        right = {"section":"two", "heading":"Milan and Venice approve parks bill",
                 "lines":["Milan and Venice approved new parks this morning."]}
        self.assertFalse(d.event_pairs([left,right]))

    def test_matching_person_verb_and_shared_setting_are_insufficient(self):
        left = {"section":"one", "heading":"Mayor Adele Cooper approves tramline extension",
                "lines":["Mayor Adele Cooper approved the tramline extension at a council session."]}
        right = {"section":"two", "heading":"Mayor Adele Cooper approves museum funding",
                 "lines":["Mayor Adele Cooper approved the museum funding at a council session."]}
        self.assertFalse(d.event_pairs([left, right]))
        right.update(heading="Mayor Adele Cooper approves transit expansion",
                     lines=["Mayor Adele Cooper approved the tramline extension at a council session."])
        self.assertEqual(d.event_pairs([left, right]), [(0, 1)])

    def test_wire_copies_and_incompatible_dates_do_not_cancel_the_partner_search(self):
        labels = ["Lima opens tramway", "Lima opened tramway extension downtown",
                  "Tramway opened in Lima", "Lima health clinic opens", "Clinic opens in Lima"]
        left = {"section":"one", "heading":labels[0], "wires":["AP"], "date":"2026-12-19",
                "lines":["Lima opened a new tramway extension downtown beside the park."]}
        right = {"section":"two", "heading":labels[2], "wires":["AFP"], "date":"2026-12-17",
                 "lines":["Passengers boarded a tramway extension in Lima when tracks opened."]}
        pairs = [(3,4), (0,1)]
        for other in ({**right,"wires":["Reuters", "AP"]}, {**right,"date":"2026-12-16"},
                      {**right,"heading":labels[0]}):
            with self.subTest(other=other):
                pages = {0:left, 2:other}
                self.assertEqual(d.read_matches(pages), ([(0,2)], {}))
                self.assertEqual(d.prioritize_reads(pairs, labels, pages, []), [(0,1), (3,4)])
        self.assertEqual(d.prioritize_reads(pairs, labels, {0:left, 2:right}, []), pairs)

    def test_strong_specialist_pairs_move_forward_once_without_adding_reads(self):
        labels = ["Dakar library opens for students", "Library opens in Dakar",
                  "Oslo hospital opens clinic", "Patients welcome clinic in Oslo hospital",
                  "Shanghai power prices fall", "Shanghai electricity prices rise",
                  "Delhi tram line launches", "Delhi launches new tram line",
                  "Solar grid launched in Tunis", "Solar grid launched in Tunis",
                  "Rotterdam damaged grid", "Rotterdam grid repairs",
                  "Baku hosts cycling championship", "Cycling championship begins in Baku",
                  "Baku welcomes cycling championship", "Cycling championship finishes in Baku",
                  "Evora factory launches processor production", "Factory starts processor production in Evora",
                  "Lima utility installs solar grid storage", "Lima installs solar storage near airport",
                  "Athens launches solar battery programme", "Solar battery programme unveiled in Athens"]
        pairs = [(i, i+1) for i in range(0, len(labels), 2)]
        class Site:
            def __init__(self, i):
                self.section = str(i)
        leads = [(Site(i), "", label) for i, label in enumerate(labels)]
        desks = {site.section for site, _, _ in leads}
        ordered = d.specialist_leads(pairs, leads, desks)
        self.assertEqual(ordered[:4], pairs[:4])
        self.assertEqual(ordered[4:6], [pairs[6], pairs[8]])
        self.assertCountEqual(ordered, pairs)
        self.assertEqual(ordered[-1], pairs[-1])
        self.assertEqual(d.specialist_leads(pairs, leads, set()), pairs)
        self.assertEqual(d.specialist_leads(pairs, leads, {"18"})[4], pairs[9])

    def test_confirm_readable_report_ahead_of_unrelated_teasers_under_same_budget(self):
        labels = ["Lima hospital opens surgery unit", "Lima opens new tramway",
                  "Lima opened tramway extension downtown", "Lima welcomes tramway extension",
                  "Portland bus routes change", "Portland reroutes bus lines",
                  "Lima opens new tramway"]
        page = {"section":"one", "heading":labels[1],
                "lines":["Lima opened a new tramway extension near the river."]}
        pairs = [(4,5),(0,1),(6,1),(2,1),(1,3)]
        order = d.prioritize_reads(pairs,labels,{1:page},[])
        self.assertEqual(order[:2], [(2,1),(4,5)])
        self.assertCountEqual(order,pairs)
        self.assertEqual(d.prioritize_reads(pairs,labels,{},[]),pairs)
        partner = {"section":"two","heading":labels[2],
                   "lines":["The tramway extension opened to passengers in Lima."]}
        self.assertEqual(d.prioritize_reads(pairs,labels,{1:page,7:partner},[])[0],(4,5))


class DiscoveryTests(unittest.TestCase):
    def test_previous_opening_can_trigger_only_a_fresh_permitted_website_read(self):
        hint = {"section":FIXED_SECTIONS[3], "heading":"Lyon celebrates the opening of its library",
                "lines":["Families attended the opening of a new library and reading room in Lyon."]}
        path = "/article/fixture-library"
        def collect(previous, deny=False, excluded=()):
            calls = []
            def fetch(host, address, robots=False):
                calls.append((host, address))
                if robots:
                    return "User-agent: *\nDisallow: /article/" if deny else ""
                if address == "/sports":
                    return f'<a href="{path}">Lyon library introduces a reading room for families</a>'
                if address == path:
                    return PAGE.replace(URL, "https://"+host+path)
                return "<main>No related stories here</main>"
            with patch.object(d.r, "get", side_effect=fetch), patch.object(d.time, "sleep"):
                result = d.discover({**REQUEST, "sections":FIXED_SECTIONS[:2], "previous":previous,
                                     "exclude_keys":excluded})
            self.assertFalse(any(host == "www.arabnews.com" for host, _ in calls))
            self.assertFalse(result["pairs"])
            return result, [p for _, p in calls if p == path]
        report, reads = collect([hint])
        self.assertEqual(reads, [path])
        self.assertEqual(report["checked"], 1)
        self.assertEqual(len(report["pages"]), 1)
        self.assertNotIn(hint["lines"][0], str(report))
        self.assertEqual(d.event_pairs([hint, *report["pages"]]), [(0, 1)])
        self.assertFalse(collect([])[1])
        self.assertFalse(collect([hint], deny=True)[1])
        self.assertFalse(collect([hint], excluded=report["attempted_keys"])[1])

    def test_dated_issuer_page_finds_reporting_with_an_unrelated_title(self):
        feed = "https://www.federalreserve.gov/feeds/press_all.xml"
        release = "/newsevents/pressreleases/other20261219a.htm"
        story = "/news/2053746"
        title = "Board adopts revised operating timetable"
        alternate = "Weekend transfers to reach rural banks in Colorado"
        self.assertFalse(d.overlaps([title, alternate]))
        xml = f"""<rss version="2.0"><channel><item>
            <title>{title}</title><link>https://www.federalreserve.gov{release}</link>
            <pubDate>Sat, 19 Dec 2026 14:00:00 GMT</pubDate>
            <description>Never use the feed as a source of facts.</description>
            </item></channel></rss>"""
        issuer = f"""<main><div id="article"><p>December 19, 2026</p><h3>{title}</h3>
            <p>On Saturday the Federal Reserve began a trial of weekend transfers for rural banks in Colorado.</p>
            <p>The program allows participating institutions to settle transactions in the evening on both days of the weekend, with the same limits as weekdays.</p></div></main>"""
        press = f"""{META}<article><h1>{alternate}</h1>
            <p>Several rural banks in Colorado recorded their first weekend transfers on Saturday when a new Federal Reserve trial began.</p>
            <p>Branch managers confirmed that customers moved funds successfully during the extended operating hours, including on Saturday evening.</p></article>"""

        def collect(index=xml, page=issuer, robots="", excluded=()):
            calls = []
            def fetch(host, path, robots=False, feed=False):
                calls.append((host, path, feed))
                if robots:
                    return rules if host == "www.federalreserve.gov" else ""
                if feed and path == "/feeds/press_all.xml":
                    return index
                if path == "/world":
                    return f'<a aria-label="{alternate}" href="{story}"><img src="photo.jpg"></a>'
                return {release:page, story:press}[path]
            rules = robots
            request = {**REQUEST, "sections":[feed, "https://www.dawn.com/world"],
                       "domains":["federalreserve.gov", "dawn.com"], "exclude_keys":excluded}
            with patch.object(d.r, "get", side_effect=fetch), patch.object(d.time, "sleep"):
                return d.discover(request), calls

        report, calls = collect()
        self.assertEqual(report["pairs"], [(0, 1)])
        self.assertEqual(report["checked"], 2)
        self.assertEqual([p["date"] for p in report["pages"]], [DAY, DAY])
        self.assertNotIn("Never use the feed", str(report))
        self.assertEqual([path for _,path,feed_request in calls if feed_request], ["/feeds/press_all.xml"])
        self.assertLess(calls.index(("www.federalreserve.gov", release, False)),
                        calls.index(("www.dawn.com", story, False)))
        for options in ({"index":"<rss>"}, {"index":xml.replace("19 Dec", "10 Dec")},
                        {"page":issuer.replace("December 19, 2026","")},
                        {"page":issuer.replace("December 19, 2026","October 19, 2026")},
                        {"page":"<meta name='robots' content='noai'>"+issuer},
                        {"robots":"User-agent: *\nDisallow: /feeds/"},
                        {"robots":"User-agent: *\nDisallow: /newsevents/"},
                        {"excluded":report["attempted_keys"]}):
            with self.subTest(options=options):
                held, calls = collect(**options)
                self.assertEqual((held["pages"], held["pairs"]), ([], []))
                self.assertNotIn(("www.dawn.com", story, False), calls)
                if "robots" in options:
                    self.assertNotIn(("www.federalreserve.gov", release, False), calls)

    def test_issuer_seed_round_robin_shares_existing_budget(self):
        sites = [d.Publisher(url, [d.urlsplit(url).hostname], 0)
                 for url in sorted(d.feeds.FEEDS)]
        leads = [(site, str(i), "A new record") for site in sites for i in range(5)]
        seeds = d.issuer_seeds(leads)
        self.assertEqual(len(seeds), min(8, 2*len(sites)))
        self.assertEqual(len({leads[i][0] for i in seeds}), min(8, len(sites)))
        self.assertFalse(d.issuer_seeds(leads[:5]))

    def test_christmas_address_matches_but_same_places_and_people_do_not(self):
        # Synthetic examples with the differing angles seen on December 25.
        a = {"section":"one", "heading":"King cautions against the harm of technology",
             "lines":["King Charles used his Christmas message to ask people to value compassion over technology.",
                      "He spoke in London during the annual broadcast about community and sustainability."]}
        b = {"section":"two", "heading":"King Charles on keeping humanity ahead of technology",
             "lines":["In a message for Christmas, King Charles focused on the role of technology in people's lives.",
                      "Compassion and the value of community featured in his address from London."]}
        c = {"section":"three", "heading":"King Charles brings family to London for Christmas",
             "lines":["King Charles joined his family at a Christmas gathering in London on Friday.",
                      "The latest official statement included further information about the royal visit."]}
        other = {"section":"four", "heading":"Pope Leo issues a Christmas call for compassion",
                 "lines":["Pope Leo emphasized compassion and humanity in his Christmas message.",
                          "He spoke about civilians caught in wars during his annual broadcast from Rome."]}
        self.assertEqual(d.overlaps([a["heading"], b["heading"]]), [(0,1)])
        self.assertEqual(d.event_pairs([a, b, c, other]), [(0,1)])

    def test_one_rare_term_can_prompt_one_read_but_never_establishes_a_match(self):
        labels = ["Spacewalk resumes after overnight delay", "Orbital coolant pump fault prompts spacewalk"]
        sites = [d.Publisher(url, REQUEST["domains"], 0) for url in FIXED_SECTIONS[:2]]
        leads = [(site, "", label) for site, label in zip(sites, labels)]
        self.assertFalse(d.overlaps(labels))
        self.assertEqual(d.newsroom_seeds(leads, []), [0])
        self.assertFalse(d.newsroom_seeds(leads, [(0,1)]))
        self.assertFalse(d.newsroom_seeds([leads[0], (sites[1], "", "Unrelated football final")], []))
        pages = [{"section": "one", "heading": labels[0], "lines": ["The spacewalk involved a coolant pump repair in orbit."]},
                 {"section": "two", "heading": labels[1], "lines": ["A spacewalk was postponed during the launch."]}]
        self.assertEqual(d.overlaps(labels, {0:pages[0]}), [(0,1)])
        self.assertFalse(d.event_pairs(pages))

    def test_repeated_unreadable_layout_preserves_remaining_budget(self):
        site = d.Publisher(FIXED_SECTIONS[0], REQUEST["domains"], 0)
        site.links = {str(i): "Title" for i in range(5)}
        with patch.object(site, "fetch", side_effect=d.r.Hold("layout")) as fetch:
            for link in site.links:
                self.assertIsNone(site.read(link, ANOW))
        self.assertEqual(fetch.call_count, 2)
        self.assertTrue(site.stopped)

    def test_same_host_public_article_only(self):
        section = FIXED_SECTIONS[0]
        for href in ["https://private.apnews.com/article/fixture", "//apnews.com/article/fixture",
                     "https://example.org/article/fixture", "https://apnews.com:444/article/fixture",
                     "/article/hello-world?token=x", "/private/../article/story", "/video/interesting-sport",
                     "/article/file.pdf", "/live/coverage-foreign", "/%2e%2e/private/file",
                     "http://apnews.com/article/story", "/news#item", "javascript:void(0)"]:
            self.assertIsNone(d.address(section, href, REQUEST["domains"]), href)
        self.assertEqual(d.address(section,"/article/example",REQUEST["domains"]),
                         "https://apnews.com/article/example")

    def test_requires_visibility_and_honors_restrictions_on_section_itself(self):
        element = '<a href="/article/fixture-story">Lyon library opens its main reading room</a>'
        def capture(snippet):
            return d.Section(FIXED_SECTIONS[0], REQUEST["domains"]).leads(snippet)
        self.assertEqual(len(capture(element)), 1)
        self.assertEqual(len(capture("<article><header><h2>"+element+"</h2></header></article>")), 1)
        self.assertFalse(capture("<article><header hidden>"+element+"</header></article>"))
        self.assertFalse(capture("<header>"+element+"</header>"))
        self.assertFalse(capture("<article><header><nav>"+element+"</nav></header></article>"))
        self.assertFalse(capture("<nav>"+element+"</nav>"))
        self.assertFalse(capture("<div hidden>"+element+"</div>"))
        self.assertFalse(capture(element.replace("<a ","<a rel='sponsored' ")))
        with self.assertRaisesRegex(d.r.Hold,"restricted"):
            capture("<meta name='robots' content='noai'>"+element)
        with self.assertRaisesRegex(d.r.Hold,"canonical_mismatch"):
            capture("<link rel='canonical' href='/other'>"+element)

    def test_visible_teaser_links_are_leads_only_and_keep_all_exclusions(self):
        title = "Lyon opens its riverside library"
        path = "/article/fixture-story"
        def capture(snippet):
            return d.Section(FIXED_SECTIONS[0], REQUEST["domains"]).leads(snippet)
        card = (f'<article class="news-teaser"><a href="{path}" class="teaser__link">'
                f'<h2 class="teaser-title">{title}</h2><p>{"Long description " * 40}</p></a></article>')
        expected = {"https://apnews.com" + path: title}
        self.assertEqual(capture(card), expected)
        self.assertEqual(capture(f'<a href="{path}" aria-label="{title}">Read more</a>'), expected)
        self.assertEqual(capture(f'<a href="{path}" aria-label="Read" title="{title}">Go</a>'), expected)
        for marker in ("teaser-sponsored", "related-teaser", "hidden teaser", "teaser-sidebar"):
            self.assertFalse(capture(card.replace("news-teaser", marker)))
        self.assertFalse(capture(card.replace("<a ", '<a rel="nofollow" ')))
        self.assertFalse(capture(card.replace("<a ", '<a aria-hidden="true" ')))
        self.assertFalse(capture(card.replace(path, "https://www.dawn.com/article/fixture-story")))
        with self.assertRaisesRegex(d.r.Hold, "restricted"):
            capture('<meta name="robots" content="noai">' + card)
        with self.assertRaisesRegex(r.Hold, "metadata"):
            r.extract(PAGE.replace("<article>", '<article class="teaser">'), URL, None, as_of=ANOW)

    def test_repeat_expired_reads_yield_to_another_source_without_discarding_links(self):
        sites = [d.Publisher(url, REQUEST["domains"], 0) for url in FIXED_SECTIONS]
        leads = [(site, "", "Headline") for site in sites]
        pairs = [(0, 1), (2, 3)]
        sites[1].counts["outside_window"] = 1
        self.assertEqual(d.defer_old_indexes(pairs, leads, {}), pairs)
        sites[1].counts["outside_window"] += 1
        self.assertEqual(d.defer_old_indexes(pairs, leads, {}), pairs[::-1])
        sites[1].counts["read"] += 1
        self.assertEqual(d.defer_old_indexes(pairs, leads, {}), pairs)

    def test_no_date_guessing(self):
        ok = r.extract(PAGE, URL, None, as_of=ANOW)
        self.assertEqual(ok["date"], DAY)
        for html, failure in [(PAGE.replace(META, ""),"metadata"),
            (PAGE.replace("2026-12-19T12", "2026-12-19T23"),"outside_window"),
            (PAGE.replace("2026-12-19T12", "2026-12-08T12"),"outside_window"),
            (PAGE.replace(META, META+META.replace("12-19", "12-18")),"date_mismatch")]:
            with self.assertRaisesRegex(r.Hold,failure):
                r.extract(html,URL,None,as_of=ANOW)

    def test_update_times_never_stand_in_for_a_missing_publication_date(self):
        base = PAGE.replace(META, "")
        for markup in (
            '<time class="timestamp" itemprop="dateModified" datetime="2026-12-19">December 19, 2026</time>',
            '<time class="timestamp" property="article:modified_time" datetime="2026-12-19"></time>',
            '<time class="timestamp" datetime="2026-12-19">Last updated December 19</time>',
            '<div class="last-updated"><span class="timestamp">December 19, 2026</span></div>',
            '<span class="published"><time itemprop="dateModified">19 December 2026</time></span>',
            '<span class="timestamp updated">19 December 2026</span>',
            '<time pubdate itemprop="dateModified" datetime="2026-12-19"></time>',
        ):
            html = base.replace("</h1>", "</h1>"+markup)
            with self.subTest(markup=markup):
                with self.assertRaisesRegex(r.Hold, "metadata"):
                    r.extract(html, URL, None, as_of=ANOW)
                with self.assertRaisesRegex(r.Hold, "metadata"):
                    r.extract(html, URL, DAY)

    def test_publication_time_survives_a_second_clock_in_either_order(self):
        stamp = '<time class="timestamp" datetime="2026-12-18">18 December 2026</time>'
        edit = '<div class="updated"><time class="timestamp" datetime="2026-12-19">19 December 2026</time></div>'
        for clocks in [stamp+edit, edit+stamp]:
            html = PAGE.replace(META, "").replace("</h1>", "</h1>"+clocks)
            self.assertEqual(r.extract(html, URL, None, as_of=ANOW)["date"], "2026-12-18")
            with self.assertRaisesRegex(r.Hold, "date_mismatch"):
                r.extract(html, URL, DAY)
        old = PAGE.replace(META, META.replace("12-19","12-01")).replace("</h1>", "</h1>"+edit)
        with self.assertRaisesRegex(r.Hold, "outside_window"):
            r.extract(old, URL, None, as_of=ANOW)

    def test_modified_stamp_is_not_an_issuer_release_dateline(self):
        url = "https://www.jpl.nasa.gov/news/sample-release/"
        label = '<span class="updated">December 19, 2026</span>'
        html = PAGE.replace(META, "").replace(URL, url).replace("</h1>", "</h1>"+label)
        with self.assertRaisesRegex(r.Hold, "metadata"):
            r.extract(html, url, None, as_of=ANOW)
        self.assertEqual(r.extract(html.replace('class="updated"', ''), url, None, as_of=ANOW)["date"], DAY)

    def test_discovery_tries_alternatives_without_reusing_denied_text(self):
        report,calls = scenario()
        self.assertEqual(len(report["pages"]),2)
        self.assertEqual(set(p["section"] for p in report["pages"]),{FIXED_SECTIONS[1],FIXED_SECTIONS[3]})
        self.assertEqual(len(report["pairs"]),1)
        self.assertEqual(sum(p=="/robots.txt" for h,p in calls),4)
        self.assertTrue(all("private" not in p for h,p in calls))
        self.assertEqual(len(calls),len(set(calls)))
        self.assertLessEqual(report["checked"],32)
        self.assertTrue(all(p["status"]=="read" for p in report["pages"]))

    def test_recovery_remembers_denials_and_all_attempted_articles_without_text(self):
        report, calls = scenario()
        keys = report["attempted_keys"]
        self.assertEqual(len(set(keys)), report["checked"])
        self.assertTrue(all(d.re.fullmatch("[a-f0-9]{64}", k) for k in keys))
        for host, path in calls:
            if path.startswith("/article/"):
                self.assertIn(d.hashlib.sha256(("https://"+host+path).encode()).hexdigest(), keys)
        stopped = {site["section"] for site in report["sites"] if site["stopped"]}
        self.assertEqual(stopped, {FIXED_SECTIONS[2]})

    def test_all_restricted_results_in_no_candidates(self):
        report,calls=scenario(True)
        self.assertEqual(report["pages"],[])
        self.assertEqual(report["pairs"],[])
        self.assertEqual(len(calls),len(set(calls)))

    def test_stops_at_prohibited_robots(self):
        with patch.object(d.r,"get",return_value="User-agent: *\nDisallow: /") as get:
            report=d.discover(REQUEST)
            self.assertEqual(get.call_count,len(REQUEST["sections"]))
            self.assertEqual(report["checked"],0)
            self.assertTrue(all(s["counts"]["index_robots_denied"]==1 and s["stopped"] for s in report["sites"]))

    def test_two_unrelated_headlines_do_not_trigger_article_reads(self):
        self.assertFalse(d.overlaps(["Lyon builds new libraries this week","Broadway theatre returns with ballet"]))
        self.assertFalse(d.overlaps(["latest world news today", "world news today latest"]))

    def test_unrelated_events_with_the_same_generic_headline_words(self):
        left = {"heading": "Death toll rises following earthquake in Chile", "section": "one",
                "lines": ["Local authorities confirmed the death toll on Monday in Santiago.",
                          "Firefighters reached a village beyond the hills of Valparaiso."]}
        right = {"heading": "Death toll after flooding in Bangladesh", "section": "two",
                 "lines": ["The death toll was confirmed on Monday by local authorities.",
                           "A river burst its banks in the eastern part of Bangladesh."]}
        self.assertEqual(d.event_pairs([left, right]), [])
        self.assertEqual(d.event_pairs([left, {**right, "heading":left["heading"]}]), [])

    def test_similar_details_later_in_body_are_found_even_when_leads_differ(self):
        left = {"heading":"Lyon prepares its riverside campus", "section":"one",
                "lines":["Volunteers gathered for a private breakfast in Lyon.",
                         "Students attended a workshop with their teachers.",
                         "Saturday marked the opening of the Marais library with bilingual books."]}
        right = {"heading":"Lyon residents visit Marais library", "section":"two",
                 "lines":["Families came from a dozen nearby villages to Lyon.",
                          "The shelves at Marais library feature bilingual books for children."]}
        self.assertEqual(d.event_pairs([left,right]), [(0,1)])
        self.assertEqual(d.event_pairs([left, {**right, "section":"one"}]), [])
        self.assertEqual(d.event_pairs([left, {**right, "lines":right["lines"][:1]}]), [])

    def test_newly_read_page_can_find_a_second_publisher_with_a_different_headline(self):
        labels = ["Lyon station sees biggest change in decades", "Marais tramway begins weekend service"]
        self.assertFalse(d.overlaps(labels))
        read = {0:{"heading":labels[0], "lines":["Marais tramway begins operations in Lyon on Saturday."]}}
        self.assertEqual(d.overlaps(labels,read),[(0,1)])

    def test_third_publisher_with_local_impact_in_later_paragraph(self):
        labels = ["Lyon opens tramway extension", "New tramway opens in Lyon",
                  "Lyon commuters regain riverside access", "Lyon commuters protest housing shortage"]
        sites = [d.Publisher(url, REQUEST["domains"], 0) for url in FIXED_SECTIONS]
        leads = [(site, "", title) for site, title in zip(sites, labels)]
        pages = {i: {"section": sites[i].section, "heading": labels[i], "wires": ["AP"],
                     "lines": ["Lyon opened the tramway extension downtown.",
                               "Passengers filled the first train.", "Families gathered to celebrate."]}
                 for i in (0, 1)}
        self.assertEqual(d.read_matches(pages), ([(0, 1)], {}))
        self.assertFalse(d.third_accounts(leads, pages, set(pages), d.overlaps(labels, pages)))
        for page in pages.values():
            page["lines"].extend(["Lyon commuters regain access to the riverside.",
                                  "Housing shortages are a national concern."])
        candidates = d.overlaps(labels, pages)
        self.assertEqual(d.third_accounts(leads, pages, set(pages), candidates), [(0, 2)])
        self.assertNotIn((0, 3), candidates)
        self.assertNotIn((1, 3), candidates)
        self.assertEqual(d.read_matches(pages), ([(0, 1)], {}))
        sites[2].stopped = True
        self.assertFalse(d.third_accounts(leads, pages, set(pages), candidates))

    def test_discovery_reaches_local_account_from_wire_pair_within_read_cap(self):
        labels = ["Lyon opens tramway extension", "New tramway opens in Lyon",
                  "Lyon commuters regain riverside access"]
        sites = {d.urlsplit(url).hostname: i for i, url in enumerate(FIXED_SECTIONS[:3])}
        def fixture(host, path, robots=False):
            if robots:
                return ""
            i = sites[host]
            if path == d.urlsplit(FIXED_SECTIONS[i]).path:
                return (f'<article class="teaser"><a href="/article/confirmed-story" '
                        f'aria-label="{labels[i]}">Read more</a></article>')
            if path != "/article/confirmed-story":
                raise AssertionError("unexpected request")
            html = f'<head>{META}</head><main><article><h1>{labels[i]}</h1>'
            if i < 2:
                return html + """
                    <p>Lyon opened the tramway extension downtown on Saturday, the Associated Press reported.</p>
                    <p>The first service started when the mayor arrived at the depot.</p>
                    <p>Families gathered to celebrate the inauguration of the tracks.</p>
                    <p>Lyon commuters regain access to the riverside following construction.</p>
                    </article></main>"""
            return html + """
                <p>Commuters in Lyon can reach the riverside again as a tramway extension opened on Saturday.</p>
                <p>Passengers travelling to the market have access to a stop beside the pedestrian crossing.
                Three platforms allow easy connections to suburban buses.</p></article></main>"""
        with (patch.object(d.r, "get", side_effect=fixture) as get, patch.object(d.time, "sleep"),
              patch.object(d, "MAX_ARTICLES", 3)):
            report = d.discover({**REQUEST, "sections": FIXED_SECTIONS[:3]})
        self.assertEqual(get.call_count, 9)  # Three robots, indexes and articles.
        self.assertEqual(report["checked"], 3)
        self.assertEqual([row["wires"] for row in report["pages"]], [["AP"], ["AP"], []])
        _, partners = d.read_matches(dict(enumerate(report["pages"])))
        self.assertEqual(partners[0], {2})
        self.assertEqual(partners[1], {2})

    def test_syndicated_headlines_do_not_monopolize_the_first_reads(self):
        labels = ["London plans riverside regeneration scheme",
                  "London plans riverside regeneration scheme",
                  "London presents riverside regeneration designs for residents"]
        ranked = d.overlaps(labels)
        self.assertEqual(ranked[-1], (0,1))
        self.assertNotEqual(ranked[0], (0,1))

    def test_follow_up_read_requires_a_third_outlet_and_two_matching_articles(self):
        pages = dict(enumerate(scenario()[0]["pages"]))
        hosts = [d.Publisher(url, REQUEST["domains"], 0) for url in FIXED_SECTIONS]
        leads = [(hosts[0], "a", "Lyon library opens reading room"),
                 (hosts[1], "b", "Marais library opens in Lyon"),
                 (hosts[2], "c", "Lyon library hours for residents"),
                 (hosts[3], "d", "Lyon library opens reading room"),
                 (hosts[0], "e", "Lyon library attracts visitors")]
        candidates = d.overlaps([x[2] for x in leads], pages)
        def choose(p=pages, checked={0, 1}, pairs=candidates):
            return d.third_accounts(leads, p, checked, pairs)
        self.assertEqual(choose(), [(0, 2)])
        self.assertFalse(choose(checked={0, 1, 2}))
        self.assertFalse(choose(pairs=[(0, 2)]))
        self.assertFalse(choose(p={0:pages[0]}))
        self.assertFalse(choose(p={0:pages[0],1:{**pages[1],"lines":["A tram in Paris."]}}))
        hosts[2].requests=d.PER_HOST
        self.assertFalse(choose())
        hosts[2].requests=0
        hosts[2].stopped=True
        self.assertFalse(choose())

    def test_do_not_spend_the_reserved_read_twice_on_the_same_event(self):
        labels = ["Lima opens tramway extension", "Tramway service opens in Lima",
                  "Lima opens tramway for passengers", "Lima commuters welcome tramway extension"]
        hosts = [d.Publisher(url, REQUEST["domains"], 0) for url in FIXED_SECTIONS]
        leads = [(h, "", label) for h, label in zip(hosts, labels)]
        pages = {i:{"section":h.section, "heading":labels[i],
                    "lines":["Lima opened a tramway extension " + detail]}
                 for i, (h, detail) in enumerate(zip(hosts, ["beside a park.", "downtown.", "by the river."]))}
        pairs = [(0,3), (1,3), (2,3)]
        self.assertEqual(d.third_accounts(leads, pages, set(pages), pairs), [])
        del pages[2]
        self.assertEqual(d.third_accounts(leads, pages, set(pages), pairs), [(0,3)])

    def test_distinct_world_topics_get_read_before_repeat_accounts(self):
        labels=['Brussels car industry talks stall','Brussels talks on car industry fail',
                'Brussels industry car talks continue','Kerch railway ferry update',
                'Ferry serves Kerch railway passengers']
        self.assertEqual(d.spread_events([(0,1),(0,2),(3,4)],labels),[(0,1),(3,4),(0,2)])

    def test_names_alone_rank_below_a_shared_development(self):
        labels = ["Paris Lyon Marseille mayors meet over drought",
                  "Paris Lyon Marseille discuss hospitals and budgets",
                  "Lyon launches tramway extension downtown",
                  "Lyon residents welcome tramway extension"]
        ranked = d.overlaps(labels)
        self.assertIn((0, 1), ranked)
        self.assertLess(ranked.index((2, 3)), ranked.index((0, 1)))

    def test_unpaired_reports_can_get_a_second_outlet_without_new_reads(self):
        leads = ["Lyon approves library plans",
                 "Paris Lyon Marseille discuss a border dispute",
                 "Lyon voters back library expansion",
                 "Lyon approves library plans"]
        page = {"section": "one", "heading": leads[0],
                "lines": ["Voters in Lyon approved a library expansion downtown on Monday."]}
        pairs = [(5,6), (7,8), (9,10), (11,12), (0,1), (3,0), (2,0)]
        order = d.follow_up_matches(pairs, leads, {0:page})
        self.assertEqual(order[:4],pairs[:4])
        self.assertEqual(order[4], (2,0))
        self.assertCountEqual(order, pairs)
        second = {"section":"two","heading":"Lyon backs library expansion",
                  "lines":["Lyon residents supported library expansion downtown."]}
        self.assertEqual(d.follow_up_matches(pairs, leads, {0:page,4:second}),pairs)
        self.assertEqual(d.follow_up_matches(pairs, leads, {}),pairs)

    def test_national_priority_only_reorders_existing_distinct_matches(self):
        urls = ["https://example.org/" + str(i) for i in range(10)]
        class Site:
            def __init__(self, path):
                self.section = path

        labels = ["Marseille library opens", "Lyon library opens",
                  "Harbour train launch", "Edinburgh train launch",
                  "Ankara rail tunnel opens", "Ankara rail tunnel starts service",
                  "Dhaka earthquake damages roads", "Earthquake in Dhaka closes schools",
                  "Ottawa budget debate", "Ottawa budget debate"]
        leads = [(Site(path), "", label) for path, label in zip(urls, labels)]
        pairs = [(i, i+1) for i in range(0, 10, 2)]
        codes = dict(zip(urls[4:], ["TR", "TR", "BD", "BD", "CA", "CA"]))
        ordered = d.balance_national(pairs, leads, codes, d.Counter(TR=3))
        self.assertEqual(ordered, [pairs[0], pairs[1], pairs[3], pairs[2], pairs[4]])
        self.assertCountEqual(ordered, pairs)
        self.assertEqual(d.balance_national(pairs, leads, {}, d.Counter()), pairs)
        with self.assertRaises(ValueError):
            d.discover({**REQUEST, "national": {"https://outside.invalid/foreign": "US"}})

    def test_limit_batch_to_five_per_publisher_and_64_overall(self):
        domains = ["bbc.com","dawn.com","nasa.gov","who.int","apnews.com","arstechnica.com",
                   "europa.eu","aljazeera.com","theguardian.com","theverge.com"]
        calls = []
        def fake(host,path,robots=False):
            calls.append((host,path))
            if robots:
                return ""
            if path=="/world":
                return "".join(f'<a href="/article/test-event-{i}">Lyon library opens district{chr(97+i)} reading{chr(97+i)} Saturday</a>' for i in range(16))
            return PAGE.replace(URL,"https://"+host+path)
        with patch.object(d.r,"get",side_effect=fake),patch.object(d.time,"sleep"):
            result=d.discover({**REQUEST,"sections":["https://"+h+"/world" for h in domains],"domains":domains})
        reads=d.Counter(host for host,path in calls if path.startswith("/article/"))
        self.assertTrue(reads)
        self.assertLessEqual(max(reads.values()),5)
        self.assertLessEqual(sum(reads.values()),64)
        self.assertEqual(len(calls),len(set(calls)))
        self.assertEqual(result["checked"],sum(reads.values()))


if __name__=="__main__":
    with contextlib.ExitStack() as stack:
        for name in ("getaddrinfo","create_connection","socket"):
            stack.enter_context(patch.object(r.socket,name,side_effect=AssertionError("Network forbidden in tests")))
        for name in ("getaddrinfo", "create_connection", "socket"):
            stack.enter_context(patch.object(d.r.socket, name, side_effect=AssertionError("Network forbidden in tests")))
        if sys.argv[1:] == ["--emit-fixture"]:
            print(d.json.dumps(scenario()[0]))
            raise SystemExit(0)
        summary=unittest.main(exit=False)
        if not summary.result.wasSuccessful():
            raise SystemExit(1)
        print(summary.result.testsRun, "page fixtures passed")
