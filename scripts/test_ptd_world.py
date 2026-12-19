"""Tests for the exact read paths used by the daily job. No network access."""
import io
import unittest
import zipfile
from datetime import datetime, timezone
from ptd_world_sources import allowed, collect, read_gkg, read_voices, BASE, GV

NOW = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
RSS = b"""<rss xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>
<item><title>Test arts &amp; culture report</title><link>https://globalvoices.org/2026/12/19/test/</link>
<category>Brazil</category><category>Arts</category><dc:creator>Test author</dc:creator>
<pubDate>Sat, 19 Dec 2026 09:00:00 GMT</pubDate></item>
<item><title>Missing date article</title><link>https://globalvoices.org/test</link></item></channel></rss>"""


def archive():
    out = io.BytesIO()
    fields = ['']*27
    fields[0:5] = ['20261219120000-2','20261219120000','1','bbc.com','https://www.bbc.com/sport/football/test']
    fields[10] = '4#Paris, Ile-de-France, France#FR#FR11#1#48#2#234#20;1#France#FR#FR##48#2#FR#190'
    fields[26] = '<PAGE_TITLE>Test football report &amp; analysis in France</PAGE_TITLE>'
    line = '\t'.join(fields)+'\n'
    with zipfile.ZipFile(out,'w') as z:
        z.writestr('20261219120000.gkg.csv',line+line.replace('-2\t','-T2\t')+line.replace('bbc.com','bbc.com.invalid'))
    return out.getvalue()


class World(unittest.TestCase):
    def test_archive(self):
        rows = list(read_gkg(archive(), NOW))
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]['countries'],['France'])
        self.assertIn(' & ',rows[0]['title'])
        self.assertEqual(rows[0]['indexed'],'2026-12-19T12:00:00Z')
        self.assertNotIn('published', rows[0])

    def test_source(self):
        rows = list(read_voices(RSS))
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]['tags'],['Brazil','Arts'])
        self.assertEqual(rows[0]['author'],'Test author')
        self.assertEqual(rows[0]['published'],'2026-12-19T09:00:00Z')
        with self.assertRaises(ValueError):
            list(read_voices(b'<!DOCTYPE test><rss/>'))

    def test_urls(self):
        self.assertTrue(allowed('https://www.reuters.com/world/story'))
        for url in ('https://cnn.com.evil.invalid/a','https://x@bbc.com/test','https://127.0.0.1/test',
                    'http://www.bbc.com/story','javascript:alert(1)','https://abcnews.go.com/'):
            self.assertFalse(allowed(url))

    def test_manifest(self):
        seen=[]
        def fixture(url, _):
            seen.append(url)
            if url==GV:
                return RSS
            if url.endswith('.txt'):
                return b'123 abc http://data.gdeltproject.org/gdeltv2/20261219120000.gkg.csv.zip\n'
            return archive()
        self.assertEqual(len(collect(fixture,NOW)),16)
        self.assertIn(BASE+'20261219120000.gkg.csv.zip',seen)
        self.assertIn(BASE+'20261218140000.gkg.csv.zip',seen)
        self.assertIn(BASE+'20261219114500.gkg.csv.zip',seen)
        self.assertEqual(len(seen),17)

    def test_fallback_manifest(self):
        seen=[]
        def fixture(url, _):
            seen.append(url)
            if url==GV: return RSS
            if url.endswith('.txt'): return b'invalid manifest'
            return archive()
        self.assertEqual(len(collect(fixture,NOW)),16)
        self.assertIn(BASE+'20261219104500.gkg.csv.zip',seen)


if __name__=='__main__':
    unittest.main()
