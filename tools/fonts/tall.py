# fonts/tall.woff2 ("NFS3 Tall"): the page's own font for the menu and the big buttons, drawn here. Capitals only,
# 8 pixels high with two-pixel stems; the em is 11 pixels, so 22px gives a pixel of 2px and 33px one of 3px
import sys
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
U = 100; EM = 11; ASC = 10; DESC = 2
# a letter and its rows from the top; "3*x" is the row x three times
ART = """A .###. 2*##.## ##### 4*##.##
B ####. 2*##.## ####. 3*##.## ####.
C .###. 2*##.## 2*##... 2*##.## .###.
D ####. 6*##.## ####.
E #### 2*##.. ###. 3*##.. ####
F #### 2*##.. ###. 4*##..
G .###. ##.## 2*##... 3*##.## .####
H 3*##.## ##### 4*##.##
I 8*##
J 5*...## 2*##.## .###.
K 2*##.## ####. 2*###.. ####. 2*##.##
L 7*##.. ####
M ##...## ###.### 2*####### ##.#.## 3*##...##
N 2*##..## ###.## 2*###### ##.### 2*##..##
O .###. 6*##.## .###.
P ####. 3*##.## ####. 3*##...
Q .###. 5*##.## .###. ...##
R ####. 2*##.## ####. 4*##.##
S .###. ##.## ##... .###. 2*...## ##.## .###.
T ###### 7*..##..
U 7*##.## .###.
V 6*##.## .###. ..#..
W 3*##...## ##.#.## 2*####### ###.### ##...##
X 2*##.## 4*.###. 2*##.##
Y 3*##..## .####. 4*..##..
Z ##### 2*...## ..##. .##.. 2*##... #####
0 .###. 6*##.## .###.
1 .## ### 6*.##
2 .###. ##.## 2*...## ..##. .##.. ##... #####
3 .###. ##.## ...## ..##. 2*...## ##.## .###.
4 4*##.## ##### 3*...##
5 ##### 2*##... ####. 2*...## ##.## .###.
6 .###. ##.## ##... ####. 3*##.## .###.
7 ##### 2*...## 2*..##. 3*.##..
8 .###. 2*##.## .###. 3*##.## .###.
9 .###. 3*##.## .#### ...## ##.## .###.
. 6*.. 2*##
, 5*.. 2*## #.
… 6*........ 2*##.##.##
' 2*## #. 5*..
! 5*## .. 2*##
? .###. ##.## ...## ..##. ..##. ..... 2*..##.
- 3*.... 2*#### 3*....
+ 2*...... ..##.. 2*###### ..##.. 2*......
& .##... ##.#.. ##.#.. .##... ##.### ##.##. ##.##. .###.#
/ 2*...## 2*..##. 2*.##.. 2*##...
: .. 2*## .. .. 2*## ..
( .## 6*##. .##
) ##. 6*.## ##.
· 3*.. 2*## 3*..
› ##.. ##.. .##. ..## ..## .##. ##.. ##.."""
glyphs = {'.notdef': TTGlyphPen(None).glyph(), 'space': TTGlyphPen(None).glyph()}; adv = {'.notdef': 5 * U, 'space': 3 * U}; cmap = {32: 'space'}
for line in ART.split('\n'):
    c, *rs = line.split(' '); rows = []
    for r in rs: rows += [r[2:]] * int(r[0]) if r[1:2] == '*' else [r]
    assert len(rows) == 8 and len({len(r) for r in rows}) == 1, (c, rows)
    pen = TTGlyphPen(None); runs = {}
    def rect(x0, y0, x1, y1): pen.moveTo((x0, y0)); pen.lineTo((x0, y1)); pen.lineTo((x1, y1)); pen.lineTo((x1, y0)); pen.closePath()
    for i, row in enumerate(rows):
        y = 7 - i; r = runs[y] = []
        for x, v in enumerate(row):
            if v != '#': continue
            if r and r[-1][1] == x: r[-1][1] = x + 1
            else: r.append([x, x + 1])
        for a, b in r: rect(a * U, y * U, b * U, (y + 1) * U)
    for y in range(7):                                                # joins, so no hairline shows between rows on fractional screens
        for a, b in runs[y]:
            for d, e in runs[y + 1]:
                if min(b, e) > max(a, d): rect(max(a, d) * U, (y + 1) * U - U // 2, min(b, e) * U, (y + 1) * U + U // 2)
    n = f'u{ord(c):04x}'; glyphs[n] = pen.glyph(); adv[n] = (len(rows[0]) + 1) * U; cmap[ord(c)] = n
    if c.isalpha(): cmap[ord(c.lower())] = n
cmap[ord('\u2019')] = cmap[ord("'")]; cmap[ord('\u2013')] = cmap[ord('-')]
fb = FontBuilder(EM * U, isTTF=True); fb.setupGlyphOrder(list(glyphs)); fb.setupCharacterMap(cmap); fb.setupGlyf(glyphs)
fb.setupHorizontalMetrics({n: (adv[n], glyphs[n].xMin if glyphs[n].numberOfContours else 0) for n in glyphs}); fb.setupHorizontalHeader(ascent=ASC * U, descent=-DESC * U)
fb.setupNameTable(dict(familyName='NFS3 Tall', styleName='Regular')); fb.setupOS2(sTypoAscender=ASC * U, sTypoDescender=-DESC * U, usWinAscent=ASC * U, usWinDescent=DESC * U); fb.setupPost()
fb.font.flavor = 'woff2'; fb.save(sys.argv[1]); print(sys.argv[1], len(glyphs), 'glyphs')
