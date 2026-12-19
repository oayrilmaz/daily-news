import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
import json
from ptd_share_policy import clean_html,clean_feed,IMAGE,refresh
class TestShare(unittest.TestCase):
    def test_owned_preview(self):
        old='''<html><head><link rel="canonical" href="https://ptdtoday.com/s/abc/"><meta property="og:title" content="Original title"><meta content='https://other.example/a.jpg' property='og:image'><meta name="twitter:image" content="https://other.example/b.jpg"><meta property="og:image:width" content="500"></head><body><img src="https://other.example/a.jpg" srcset="https://other.example/b.jpg 2x"><p>Original body</p><a href="https://publisher.example/report">Source</a></body></html>'''
        new=clean_html(old,True)
        self.assertEqual(new,clean_html(new,True))
        self.assertEqual(new.count('property="og:image"'),1)
        self.assertIn(IMAGE,new);self.assertNotIn('other.example',new)
        self.assertIn('Original body',new);self.assertIn('https://ptdtoday.com/s/abc/',new)
        self.assertIn('https://publisher.example/report',new)
    def test_feed_and_scope(self):
        with TemporaryDirectory() as td:
            root=Path(td);(root/'data').mkdir();(root/'s').mkdir()
            f=root/'data/news.json';f.write_text(json.dumps({'items':[{'title':'Original','image':'https://example.com/photo.jpg','url':'https://example.com/story'}]}))
            (root/'cosmos-next.html').write_text('<html><head></head><body>Private app</body></html>')
            (root/'s/a.html').write_text('<html><head></head><body>Story</body></html>')
            self.assertEqual(refresh(root),2);self.assertEqual(refresh(root),0)
            self.assertEqual(json.loads(f.read_text())['items'][0]['image'],IMAGE)
            self.assertNotIn(IMAGE,(root/'cosmos-next.html').read_text())
if __name__=='__main__':unittest.main()
