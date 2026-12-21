import base64, pathlib, re, shutil
root = pathlib.Path(__file__).parent
def uri(p): return 'data:image/png;base64,' + base64.b64encode(p.read_bytes()).decode()
css = (root/'src/styles.css').read_text()
logo = uri(root/'public/logo.png')
logo_w = uri(root/'public/logo-white.png')     # white logo for dark backgrounds
partners = {f'{{{{P_{p.stem}}}}}': uri(p) for p in (root/'public/partners').glob('*.png')}
out = root/'dist'; out.mkdir(exist_ok=True)
def modal(name, key):
    x = (root/f'src/legal/{name}.body.html').read_text()
    x = re.sub(r'id="(\w+)"', lambda m: f'id="{key}-{m.group(1)}"', x)
    return x.replace('href="privacy.html"', 'href="privacy.html" data-open="privacy"').replace('href="terms.html"', 'href="terms.html" data-open="terms"')
MODALS = {'{{M_privacy}}': modal('privacy','pp'), '{{M_terms}}': modal('terms','tt')}
def finish(t):
    for k, v in MODALS.items(): t = t.replace(k, v)
    t = t.replace('/*CSS*/', css).replace('{{LOGO_W}}', logo_w).replace('{{LOGO}}', logo)
    for k, v in partners.items(): t = t.replace(k, v)
    return t
for p in (root/'src').glob('*.html'):
    if p.name.startswith('_'): continue
    (out/p.name).write_text(finish(p.read_text()))
tpl = (root/'src/_legal.html').read_text()
DOCS = {'privacy': ('นโยบายความเป็นส่วนตัว', '12 ธันวาคม 2569'), 'terms': ('ข้อกำหนดการใช้งาน', '12 ธันวาคม 2569')}
for name, (title, updated) in DOCS.items():
    body = (root/f'src/legal/{name}.body.html').read_text()
    toc = ''.join(f'<li><a href="#{i}">{re.sub(r"^\d+\.\s*", "", t)}</a></li>' for i, t in re.findall(r'<h2 id="(\w+)">(.*?)</h2>', body))
    html = tpl.replace('{{TITLE}}', title).replace('{{UPDATED}}', updated).replace('{{TOC}}', toc).replace('{{BODY}}', body)
    (out/f'{name}.html').write_text(finish(html))
shutil.copy(root/'public/logo.png', out/'logo.png')  # emails reference https://register.dekmns.com/logo.png
