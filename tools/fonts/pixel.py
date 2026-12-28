# fonts/pixel-*.woff2: Silkscreen (SIL OFL 1.1, fonts/LICENSE-silkscreen.txt) with a clearer 4, M and W, and a slanted
# bold for the titles whose rows step sideways by whole pixels at 16px. Changed versions, so under another name
import sys
from fontTools.ttLib import TTFont
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
SRC, OUT = sys.argv[1], sys.argv[2]; P = 125; U = 250                 # a font pixel: in Silkscreen, in ours (2000 to the em)
NEW = {'400': {'4': ['#..#', '#..#', '####', '...#', '...#']}, '700': {'4': ['##.##', '##.##', '#####', '...##', '...##'],
  'Mm': ['##...##', '###.###', '#######', '##.#.##', '##...##'], 'Ww': ['##...##', '##...##', '##.#.##', '#######', '.##.##.']}}
def pixels(t, n, P=P):
    g = t.getGlyphSet(); p = DecomposingRecordingPen(g); g[n].draw(p); cs = []; cur = []
    for op, a in p.value:
        if op in ('moveTo', 'lineTo'): cur.append(a[0])
        elif op in ('closePath', 'endPath'): cs.append(cur); cur = []
        else: return None                                              # not a pixel glyph
    pts = [q for c in cs for q in c]
    if not pts: return set()
    def inside(x, y):
        w = 0
        for c in cs:
            for (x0, y0), (x1, y1) in zip(c, c[1:] + c[:1]):
                if (y0 <= y) != (y1 <= y) and x0 + (y - y0) * (x1 - x0) / (y1 - y0) > x: w += 1 if y1 > y0 else -1
        return w != 0
    X = [q[0] for q in pts]; Y = [q[1] for q in pts]
    return {(i, j) for j in range(int(min(Y) // P), int(max(Y) // P) + 1) for i in range(int(min(X) // P), int(max(X) // P) + 1) if inside(i * P + P / 2, j * P + P / 2)}
def build(w, slant, name):
    t = TTFont(f'{SRC}/silkscreen-latin-{w}-normal.woff2'); cmap = t.getBestCmap(); glyphs = {}; adv = {}; skipped = []
    for n in t.getGlyphOrder():
        px = pixels(t, n)
        if px is None: skipped.append(n); px = set()
        wide = t['hmtx'][n][0] // P
        for chars, art in NEW[w].items():
            if n in [cmap.get(ord(c)) for c in chars]: px = {(i + 1, 4 - r) for r, row in enumerate(art) for i, c in enumerate(row) if c == '#'}; wide = len(art[0]) + 2
        off = (lambda j: ((j + 1) // 2) * (U // 2) if slant else 0)   # one screen pixel every other row
        pen = TTGlyphPen(None)
        def rect(x0, y0, x1, y1): pen.moveTo((x0, y0)); pen.lineTo((x0, y1)); pen.lineTo((x1, y1)); pen.lineTo((x1, y0)); pen.closePath()
        rows = {}
        for i, j in sorted(px): rows.setdefault(j, []).append(i)
        runs = {}
        for j, xs in rows.items():
            r = []
            for i in xs:
                if r and r[-1][1] == i: r[-1][1] = i + 1
                else: r.append([i, i + 1])
            runs[j] = [(a * U + off(j), b * U + off(j)) for a, b in r]; [rect(a, j * U, b, (j + 1) * U) for a, b in runs[j]]
        for j in runs:                                                 # joins, so no hairline shows between rows on fractional screens
            for a, b in runs[j]:
                for c, d in runs.get(j + 1, []):
                    if min(b, d) > max(a, c): rect(max(a, c), (j + 1) * U - U // 2, min(b, d), (j + 1) * U + U // 2)
        glyphs[n] = pen.glyph(); adv[n] = wide * U
    fb = FontBuilder(2000, isTTF=True); fb.setupGlyphOrder(t.getGlyphOrder()); fb.setupCharacterMap(cmap); fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics({n: (adv[n], glyphs[n].xMin if glyphs[n].numberOfContours else 0) for n in glyphs}); h = t['hhea']
    fb.setupHorizontalHeader(ascent=h.ascent * 2, descent=h.descent * 2); fb.setupNameTable(dict(familyName='NFS3 Pixel', styleName=name, copyright='Based on Silkscreen, Copyright 2001 The Silkscreen Project Authors', licenseDescription='SIL Open Font License 1.1'))
    fb.setupOS2(sTypoAscender=h.ascent * 2, sTypoDescender=h.descent * 2, usWinAscent=h.ascent * 2, usWinDescent=-h.descent * 2); fb.setupPost(); fb.font.flavor = 'woff2'
    f = f"{OUT}/pixel-{w}{'-slant' if slant else ''}.woff2"; fb.save(f); print(f, 'left out:', [n for n in skipped if n in cmap.values()] or 'nothing')
build('400', False, 'Regular'); build('700', False, 'Bold'); build('700', True, 'Bold Italic')
