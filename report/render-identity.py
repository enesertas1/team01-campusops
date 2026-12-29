"""Build the category draft from identity-access.md using ReportLab and Segoe UI or DejaVu Sans."""
import re
from pathlib import Path
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import Paragraph
from xml.sax.saxutils import escape

folder = Path(__file__).resolve().parent
source = folder / 'identity-access.md'
for key, win, linux in [('Body', 'segoeui', 'DejaVuSans'), ('Strong', 'segoeuib', 'DejaVuSans-Bold')]:
    font = Path('C:/Windows/Fonts') / (win + '.ttf')
    if not font.exists():
        font = Path('/usr/share/fonts/truetype/dejavu') / (linux + '.ttf')
    pdfmetrics.registerFont(TTFont(key, str(font)))
width, height = A4
margin = 41
span = width - margin * 2
navy, teal, ink, cool, white = '#142F44', '#006B62', '#223D50', '#4D6675', '#FFFFFF'
pages = re.split(r'^# ', source.read_text('utf-8'), flags=re.M)[1:]
doc = Canvas(str(source.with_suffix('.pdf')), pagesize=A4, invariant=1)
doc.setTitle('CampusOps | Kimlik, erişim ve oturum | Team 01')
doc.setAuthor('SE 4462 | Team 01')


def rect(x, y, w, h, color):
    doc.setFillColor(HexColor(color))
    doc.rect(x, height-y-h, w, h, stroke=0, fill=1)


def text(x, y, label, size, color=navy, font='Body', right=False):
    doc.setFillColor(HexColor(color))
    doc.setFont(font, size)
    (doc.drawRightString if right else doc.drawString)(x, height-y, label)


def para(value, w, size=10.6, color=ink, font='Body'):
    def link(m):
        target = (folder / m[2]).resolve()
        assert target.is_file() and target.is_relative_to(folder.parent)
        return '<font color="#006B62" size="8.8">' + m[1] + '</font>'
    html = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', link, escape(value))
    p = Paragraph(html, ParagraphStyle('body', fontName=font, fontSize=size,
                  leading=size*1.37, textColor=HexColor(color)))
    p.wrap(w, height)
    return p


def page(index, content, scale, draw):
    title, *blocks = content.strip().split('\n\n')
    x = margin
    y = 104
    if draw:
        rect(margin, 23, 32, 4, teal)
        text(x, 46, 'SE 4462    /    CAMPUSOPS     +     TEAM 01    /    PACK A', 9, teal, 'Strong')
        text(width-x, 46, 'ÇALIŞMA TASLAĞI    /    29.12.2026', 9, cool, 'Strong', True)
        text(x, 84, title, 24, navy, 'Strong')
        rect(x, height-45, span, 0.7, '#ACC4C9')
        version = {'Görünürlük değişince erişim': '999e8ec',
                   'Before Fix · Arşiv kayıtları': 'ARŞİV',
                   'Before Fix · Orijinal ZIP ölçümü': 'PACK A  /  d72c8fc'}.get(title, 'dc06366')
        text(x, height-26, 'TEAM 01     /     YEREL DOĞRULAMA                                      ' + version, 8.5, cool, 'Strong')
        text(width-x, height-26, f'{index:02}   /   {len(pages):02}', 9, teal, 'Strong', True)
    for b in blocks:
        if b.startswith('## '):
            y += 15*scale
            if draw:
                text(x, y, b[3:], 13.8*scale, teal, 'Strong')
            y += 9*scale
            continue
        if b.startswith('|'):
            lines = b.splitlines()
            cols = [v.strip() for v in lines[0].strip('|').split('|')]
            sizes = {'Ölçüm': [0.25, 0.32, 0.43], 'Başlangıç': [0.22, 0.53, 0.25],
                     'İşlem': [0.51, 0.20, 0.29], 'PostgreSQL ölçümü': [0.40, 0.10, 0.10, 0.20, 0.20],
                     'Tarayıcı gözlemi': [0.41, 0.27, 0.32],
                     'Sayfa ve sınır': [0.22, 0.39, 0.39],
                     'Görünürlük': [0.32, 0.34, 0.34],
                     'Kontrol': [0.34, 0.23, 0.21, 0.22],
                     'PostgreSQL': [0.46, 0.15, 0.15, 0.24]}[cols[0]]
            for j, line in enumerate([lines[0]] + lines[2:]):
                row = [v.strip() for v in line.strip('|').split('|')]
                assert len(row) == len(sizes)
                cells = [para(v, s*span-14, 9.65*scale, white if not j else ink,
                              'Strong' if not j else 'Body') for v, s in zip(row, sizes)]
                h = max(cell.height for cell in cells) + 10*scale
                if draw:
                    rect(x, y, span, h, navy if not j else ('#EDF5F5' if j % 2 else '#F7F9FA'))
                    offset = x
                    for cell, w in zip(cells, sizes):
                        cell.drawOn(doc, offset+7, height-y-(h+cell.height)/2)
                        offset += w*span
                y += h
        else:
            gap = b.startswith('> ')
            ref = b.startswith('[tests/')
            padding = 10*scale if gap else 0
            p = para(b.removeprefix('> '), span-2*padding, (9.8 if gap else 9.1 if ref else 10.75)*scale,
                     '#774019' if gap else cool if ref else ink)
            if draw:
                if gap:
                    rect(x, y, span, p.height+2*padding, '#FFF4E5')
                    rect(x, y, 3, p.height+2*padding, '#B86019')
                p.drawOn(doc, x+padding, height-y-p.height-padding)
            y += p.height + 2*padding
        y += 10*scale
    return y


for i, content in enumerate(pages, 1):
    scale = 1.08
    while page(i, content, scale, False) > height-51:
        scale -= 0.01
        if scale < 0.86:
            raise ValueError(f'Shorten page {i} before rendering.')
    bottom = page(i, content, scale, True)
    print(f'Page {i} | scale {scale:.2f} | bottom {bottom:.1f}')
    doc.showPage()
doc.save()
