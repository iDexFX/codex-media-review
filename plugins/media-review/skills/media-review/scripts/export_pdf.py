"""Export a Media Review snapshot from a trusted local source and JSON on stdin."""
import io
import json
import math
import subprocess
import sys
from pathlib import Path

from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

PAPER = '#16191E'
INK = '#EEF1F5'
MUTED = '#B1BAC7'
COLORS = {'red':'#EF4036', 'green':'#16A465', 'blue':'#3183F7', 'yellow':'#FFCC24'}


def font():
    for file in ('/System/Library/Fonts/Supplemental/Arial.ttf',
                 '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 'C:/Windows/Fonts/arial.ttf',
                 '/Library/Fonts/Arial.ttf'):
        if Path(file).is_file():
            pdfmetrics.registerFont(TTFont('Review', file))
            return
    raise RuntimeError('Install Arial or DejaVu Sans for PDF export')


def lines(text, size, width):
    for line in str(text).splitlines():
        current = ''
        for ch in line:
            if current and pdfmetrics.stringWidth(current + ch, 'Review', size) > width:
                left, sep, right = current.rpartition(' ')
                yield left if sep and left else current
                current = right if sep and left else ''
            current += ch
        yield current


def overlay(pdf, mark, number, project):
    points = [project(x,y) for x,y in mark['xy']]
    x,y = points[0]
    u,v = points[-1]
    color = HexColor(COLORS[mark['color']])
    pdf.setStrokeColor(color)
    pdf.setLineWidth(2.6)
    pdf.setLineCap(1)
    pdf.setLineJoin(1)
    if mark['tool'] == 'метка':
        pdf.saveState()
        pdf.setFillColor(HexColor(PAPER))
        pdf.setFillAlpha(0.7)
        pdf.setStrokeAlpha(0.6)
        pdf.setLineWidth(2.6 / 1.5)
        pdf.circle(x,y,11,fill=1)
        pdf.restoreState()
        pdf.setFillColor(HexColor(INK))
        pdf.setFont('Review',10)
        pdf.drawCentredString(x,y-3.5,str(number))
    elif mark['tool'] == 'овал':
        pdf.ellipse(min(x,u),min(y,v),max(x,u),max(y,v))
    else:
        pen = pdf.beginPath()
        pen.moveTo(x,y)
        for point in points[1:]:
            pen.lineTo(*point)
        if mark['tool'] == 'стрелка':
            angle = math.atan2(v-y,u-x)
            for a in (angle-.48,angle+.48):
                pen.moveTo(u,v)
                pen.lineTo(u-14*math.cos(a),v-14*math.sin(a))
        pdf.drawPath(pen)


def export(source, output, data):
    meta = data['source']
    if source.name != meta['name'] or not source.is_file():
        raise ValueError('Check the source name and revision')
    if output.suffix.lower() != '.pdf' or output.exists():
        raise ValueError('Choose a new PDF filename')
    font()
    ru = data.get('language') == 'ru'
    w,h = meta['width'],meta['height']
    fps = meta['fps']
    groups = {}
    for i,mark in enumerate(data['marks'],1):
        groups.setdefault(mark['frame'],[]).append((i,mark))
    if not groups:
        groups[data.get('currentFrame',0)] = []
    if any(type(n) is not int or n < 0 for n in groups):
        raise ValueError('Invalid frame index')
    buffer = io.BytesIO()
    pdf = Canvas(buffer,pagesize=(960,680),pageCompression=1)
    pdf.setTitle('Media Review — ' + source.name)
    def label(x,y,value,size=12,color=INK):
        pdf.setFont('Review',size)
        pdf.setFillColor(HexColor(color))
        pdf.drawString(x,y,value)
    for position,(frame,marks) in enumerate(sorted(groups.items())):
        raw = subprocess.check_output(['ffmpeg','-nostdin','-v','error','-protocol_whitelist','file,pipe',
            '-i',str(source.resolve()),'-vf',f'select=eq(n\\,{frame})',
            '-frames:v','1','-c:v','mjpeg','-q:v','2','-f','image2pipe','pipe:1'])
        if not raw:
            raise ValueError(f'Frame {frame+1} unavailable')
        image = ImageReader(io.BytesIO(raw))
        if image.getSize() != (w,h):
            raise ValueError('Source dimensions differ from preview')
        scale = min(888/w,424/h)
        width,height = w*scale,h*scale
        x0,y0 = (960-width)/2,604-height
        heading = (('Кадр ' if ru else 'Frame ') + str(frame+1) + f'   /   {frame/fps:.3f} s'
                   if meta['movie'] else ('Изображение' if ru else 'Image'))
        notes = []
        if position == 0 and data.get('comment'):
            notes.append(('Общее' if ru else 'General',data['comment'],INK))
        for i,m in marks:
            if m.get('text'):
                notes.append((str(i),m['text'],COLORS[m['color']]))
        def page():
            pdf.setFillColor(HexColor(PAPER))
            pdf.rect(0,0,960,680,fill=1,stroke=0)
            label(36,645,'MEDIA REVIEW',11,'#70DEC1')
            label(36,621,heading,17)
            name = source.name
            while pdfmetrics.stringWidth(name,'Review',12)>600:
                name = '…'+name[2:]
            pdf.setFont('Review',12)
            pdf.drawRightString(924,630,name)
            label(36,18,'Media Review',10,MUTED)
            label(894,18,str(pdf.getPageNumber()),10,MUTED)
        page()
        pdf.drawImage(image,x0,y0,width,height)
        for i,m in marks:
            overlay(pdf,m,i,lambda x,y:(x0+x*scale,y0+height-y*scale))
        y = y0-26
        for number,text,color in notes:
            for j,line in enumerate(lines(text,13,795)):
                if y < 43:
                    pdf.showPage()
                    page()
                    y = 582
                    j = 0
                if j == 0:
                    pdf.setFillColor(HexColor(color))
                    pdf.circle(41,y+4,4,fill=1,stroke=0)
                    label(53,y,number,12)
                label(116,y,line,13)
                y -= 18
            y -= 6
        pdf.showPage()
    pdf.save()
    with output.open('xb') as dest:
        dest.write(buffer.getvalue())


if __name__ == '__main__':
    export(Path(sys.argv[1]),Path(sys.argv[2]),json.load(sys.stdin))
