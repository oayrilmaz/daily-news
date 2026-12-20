import unittest,tempfile,json
from pathlib import Path
from ptd_reader_migrate import migrate,collect,MARK
class Archive(unittest.TestCase):
 def test_archive(self):
  with tempfile.TemporaryDirectory() as d:
   r=Path(d);(r/'articles').mkdir();(r/'ai-news').mkdir();(r/'data').mkdir()
   p=r/'articles/dev_test.html';p.write_text('''<html><head><meta property="og:title" content="Copper scenario"></head><body><div class="wrap"><header><h1 class="brand">PTD Today</h1></header><article><div class="meta">Critical minerals • Global • 2026-12-19T18:22:02.683Z</div><h1>Copper scenario</h1><p class="lede">Changes could affect supply chains.</p><section class="cosmosBlock"><div class="eyebrow">Why COSMOS noticed this today</div><p>Potential pressure point.</p></section><div class="content"><p>Original scenario narrative.</p></div><section class="evidenceBox"><a href="https://www.usgs.gov/example">Original reference</a></section><a href="javascript:alert(1)">unsafe</a><span class="confidence">99% confidence</span></article></div></body></html>''')
   new=r/'ai-news'/('a'*24+'.html');new.write_text('<html><head><meta name="ptd-article-id" content="/ai-news/'+'a'*24+'.html"></head><body>New article</body></html>')
   changed,rows=migrate(r);self.assertEqual(changed,1);self.assertEqual(len(rows),1);s=p.read_text();self.assertIn(MARK,s);self.assertIn('noindex,follow',s);self.assertIn('Original scenario narrative.',s);self.assertIn('https://www.usgs.gov/example',s);self.assertNotIn('javascript:',s);self.assertNotIn('99% confidence',s);self.assertNotIn('Why COSMOS noticed this today',s);self.assertIn('Not a report of an established event',s);self.assertIn('2026-12-19T18:22:02.683Z',s);self.assertEqual(migrate(r)[0],0);self.assertEqual(p.read_text(),s);self.assertIn('New article',new.read_text())
 def test_unknown_date_and_no_sources(self):
  with tempfile.TemporaryDirectory() as d:
   r=Path(d);(r/'ai').mkdir();p=r/'ai/old.html';p.write_text('<html><head></head><body><main class="article-wrap"><h1>Old AI article</h1><p>Original text.</p></main></body></html>');s,row=collect(p,r);self.assertEqual(row['created_at'],'');self.assertIn('No external source links',s);self.assertIn('Original publication date unavailable',s)
if __name__=='__main__':unittest.main()
