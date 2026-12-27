"""Render only the public, signed-out CediSmart web login from its actual HTML.
No login, API request, JavaScript, customer profile or personal data is used.
Requires weasyprint and PyMuPDF.
"""
from weasyprint import HTML
from lxml import html
from pathlib import Path
import fitz
doc=html.parse('app/index.html');body=doc.xpath('//body')[0]
keep=[e for e in body if 'coin-bg-layer' in (e.get('class') or '') or e.get('id')=='auth-container']
for element in body.xpath('.//*[@id="login-submit-btn"]'):
 element.tag='div';element.attrib.pop('type',None)
 for spinner in element.xpath('.//*[contains(@class,"spinner")]'): spinner.getparent().remove(spinner)
content=''.join(html.tostring(e,encoding='unicode') for e in keep)
css=Path('app/app.css').read_text()
override="""@page {size:1280px 800px;margin:0} html,body{width:1280px;height:800px;min-height:800px;margin:0;overflow:hidden} .auth-wrapper{height:800px;min-height:800px;width:1280px;padding:24px;display:flex;justify-content:center;align-items:center} .auth-card{width:440px;max-width:440px} .coin-bg-layer{position:absolute;width:1280px;height:800px;overflow:hidden} .coin-bg-layer svg{position:absolute} input{color:var(--text-primary);height:40px;padding:10px 14px} .input-group{margin-bottom:13px} .auth-header{margin-bottom:20px} #login-submit-btn{height:42px;display:block;text-align:center;line-height:42px;padding:0} #login-submit-btn .btn-text{display:inline;color:white;font-weight:700;line-height:42px} .auth-top-actions{margin-bottom:12px}"""
raw=f'<!DOCTYPE html><html><head><meta charset="utf-8"><style>{css}{override}</style></head><body class="dark-mode">{content}</body></html>'
HTML(string=raw,base_url=str(Path('app').resolve())+'/').write_pdf('/tmp/cedi-web-public.pdf')
d=fitz.open('/tmp/cedi-web-public.pdf')
assert len(d)==1,len(d)
d[0].get_pixmap(matrix=fitz.Matrix(4/3,4/3),alpha=False).save('/tmp/cedi-web-public.png')
