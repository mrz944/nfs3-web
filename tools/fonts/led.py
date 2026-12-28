# fonts/led.woff2: seven-segment digits (own work) for the counters, lap times and the countdown
import sys
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
W, H, T, G, SL, L = 480, 780, 138, 10, .1, 46          # digit's width, height, stroke, gap, slant, side bearing
def poly(pen, pts):
    area = sum(a[0]*b[1]-b[0]*a[1] for a, b in zip(pts, pts[1:]+pts[:1]))
    if area > 0: pts = pts[::-1]
    p = [(round(L + x + y*SL), round(y)) for x, y in pts]; pen.moveTo(p[0]); [pen.lineTo(q) for q in p[1:]]; pen.closePath()
def hbar(y): h = T/2; return [(h+G, y), (T+G, y+h), (W-T-G, y+h), (W-h-G, y), (W-T-G, y-h), (T+G, y-h)]
def vbar(x, y0, y1): h = T/2; return [(x, y0+G), (x+h, y0+h+G), (x+h, y1-h-G), (x, y1-G), (x-h, y1-h-G), (x-h, y0+h+G)]
h = T/2; m = H/2
S = dict(a=hbar(H-h), g=hbar(m), d=hbar(h), f=vbar(h, m, H-h), b=vbar(W-h, m, H-h), e=vbar(h, h, m), c=vbar(W-h, h, m))
D = {'0':'abcdef','1':'bc','2':'abged','3':'abgcd','4':'fgbc','5':'afgcd','6':'afgedc','7':'abc','8':'abcdefg','9':'abcdfg'}
N = dict(zip('0123456789', 'zero one two three four five six seven eight nine'.split()))
glyphs, adv, cmap = {}, {}, {}
def add(name, ch, polys, w):
    pen = TTGlyphPen(None); [poly(pen, p) for p in polys]; glyphs[name] = pen.glyph(); adv[name] = (round(w), 0)
    if ch: cmap[ord(ch)] = name
add('.notdef', None, [], 600); add('space', ' ', [], 300)
for ch, seg in D.items():
    add(N[ch], ch, [S[s] for s in seg], 600)          # every digit is as wide: 12px at 20px; the 1 is on the right-hand segments
sq = lambda x, y: [(x, y), (x+T, y), (x+T, y+T), (x, y+T)]
add('period', '.', [sq(0, 0)], 250); add('colon', ':', [sq(0, 170), sq(0, 490)], 250); add('hyphen', '-', [S['g']], 600)
fb = FontBuilder(1000, isTTF=True); fb.setupGlyphOrder(list(glyphs)); fb.setupCharacterMap(cmap); fb.setupGlyf(glyphs)
fb.setupHorizontalMetrics({k: (a, glyphs[k].xMin if glyphs[k].numberOfContours else 0) for k, (a, _) in adv.items()})
fb.setupHorizontalHeader(ascent=850, descent=-150); fb.setupNameTable(dict(familyName='NFS3 LED', styleName='Regular')); fb.setupOS2(sTypoAscender=850, sTypoDescender=-150, usWinAscent=850, usWinDescent=150); fb.setupPost()
fb.font.flavor = 'woff2'; fb.save(sys.argv[1])
