# -*- coding: utf-8 -*-
"""Генератор пиксель-спрайтов Chat RPG: классы и боссы, 16×16 → SVG (crispEdges).
Запуск: python3 tools/gen_sprites.py"""
import io, os

S = 16  # размер сетки

def render_rows(rows, pal):
    out = []
    used = {}
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch == '.':
                continue
            c = pal[ch]
            used[ch] = used.get(ch, 0) + 1
            out.append('<rect x="%d" y="%d" width="1" height="1" fill="%s"/>' % (x, y, c))
    return out, used

def render_rows(rows, pal):
    out = []
    used = {}
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch == '.':
                continue
            c = pal[ch]
            used[ch] = used.get(ch, 0) + 1
            out.append('<rect x="%d" y="%d" width="1" height="1" fill="%s"/>' % (x, y, c))
    return out, used

def make(name, pal, rows):
    assert len(rows) == S, name + ': rows=' + str(len(rows))
    for i, r in enumerate(rows):
        assert len(r) == S, '%s row %d len=%d: %r' % (name, i, len(r), r)
    head = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" shape-rendering="crispEdges">' % (S, S, S * 8, S * 8)
    body, used = render_rows(rows, pal)
    io.open(os.path.join('server', 'public', 'sprites', name + '.svg'), 'w', encoding='utf-8').write('\n'.join([head] + body + ['</svg>']))
    # кадр B: спрайт «проседает» на 1px (шаг) и моргает глазами (E → пусто)
    b_rows = ['.' * S] + [r.replace('E', '.') for r in rows[:15]]
    body_b, _ = render_rows(b_rows, pal)
    io.open(os.path.join('server', 'public', 'sprites', name + 'b.svg'), 'w', encoding='utf-8').write('\n'.join([head] + body_b + ['</svg>']))
    print(name, 'ok,', len(used), 'цветов')

os.makedirs(os.path.join('server', 'public', 'sprites'), exist_ok=True)

# ---------------------------------------------------------------- классы
make('warrior',
     {'H': '#5E6B7E', 'S': '#B9C3D2', 'C': '#8391A5', 'R': '#C6363C', 'W': '#DDE4EE', 'G': '#E8C26A', 'K': '#E8B08A'},
     ['......RR........',
      '.....HHHHH......',
      '....HHHHHHH.....',
      '....HSSSSSH.....',
      '....HSSSSSH..W..',
      '....SKKKKKKS.W..',
      '....SKKKKKKS.W..',
      '.....KKKKK...W..',
      '..CCCCCCCCCCCW..',
      '..CCCCCCCCCCGG..',
      '..CCCCCCCCCC.W..',
      '..C.CCCCCCC..W..',
      '...CCCCCCCC..W..',
      '...CCCCCCCC..G..',
      '...CC....CC.....',
      '...CC....CC.....'])

make('mage',
     {'P': '#7A4FC9', 'D': '#57379B', 'S': '#E8B08A', 'K': '#E8B08A', 'B': '#E4E4EA', 'Y': '#FFD34D', 'T': '#7A5230'},
     ['.......YY.......',
      '......PPPP......',
      '.....PPPPPP.....',
      '....PPPPPPPP....',
      '...PPPPPPPPPP...',
      '..PPPPPPPPPPPP..',
      '.....SSSSSS..T..',
      '....SKKKKKKS.T..',
      '....SKKKKKKS.T..',
      '....SBBBBBBS.T..',
      '.....BBBBBB..T..',
      '....DDDDDDDD.T..',
      '...DDDDDDDDDDT..',
      '...DDDDDDDDDD.T.',
      '...DDDDDDDDDD.T.',
      '...DDD....DD.T..'])

make('ranger',
     {'G': '#3E7C3F', 'K': '#E8B08A', 'L': '#8A6640', 'B': '#7A5230', 'W': '#E8E4D8'},
     ['.....GGGGG......',
      '....GGGGGGG.....',
      '...GGGGGGGGG..B.',
      '...GGKKKKKGG..W.',
      '...GKKKKKKKG..W.',
      '....KKKKKKK...W.',
      '....KKKKKKK...W.',
      '...LLLLLLLLL..W.',
      '..LLLLLLLLLLL.W.',
      '..LLLLLLLLLLL.W.',
      '..LLLLLLLLLLL.W.',
      '..LLLLLLLLLLL.W.',
      '..LLLL.LLLLL.W..',
      '..LLLL.LLLLL.B..',
      '..LLL...LLL.....',
      '..LL.....LL.....'])

make('cleric',
     {'W': '#EFE9DA', 'Y': '#E8C26A', 'S': '#E8B08A', 'K': '#E8B08A', 'H': '#FFE9A0'},
     ['......HHHH......',
      '.....H....H.....',
      '......SSSS......',
      '.....SKKKKS.....',
      '.....SKKKKS.....',
      '......SSSS......',
      '.....WWWWWW.....',
      '....WWWWYWWW....',
      '....WWWWYWWW....',
      '....WWYYYWW.....',
      '....WWWWYWWW....',
      '...WWWWWWWWW....',
      '...WWWWWWWWW....',
      '...WWWWWWWWW....',
      '...WWWW.WWWW....',
      '...WWWW.WWWW....'])

# ---------------------------------------------------------------- боссы
make('goblin',
     {'G': '#5E9C3F', 'D': '#487A2F', 'E': '#FF5A5F', 'K': '#FFD8A8', 'Y': '#FFD34D', 'M': '#2E4A20', 'T': '#7A5230'},
     ['....Y.Y.Y.Y.....',
      '....YYYYYYY.....',
      '..G.GGGGGGG.G...',
      '..GGGGGGGGGGG...',
      '..GGKEKKEKGG....',
      '..GGGGGGGGGG....',
      '...GMGGMMGG.....',
      '...GGGGGGGG..T..',
      '..GGGGGGGGGG.T..',
      '..GGGGGGGGGG.T..',
      '..GGGGGGGGGG.T..',
      '...GGGGGGGG..T..',
      '...GGGGGGGG..T..',
      '...GG....GG.....',
      '...GG....GG.....',
      '..DGG....GGD....'])

make('troll',
     {'T': '#7C8FA6', 'D': '#5D6F85', 'E': '#FFD34D', 'M': '#2E3A4A', 'C': '#6B4A2E'},
     ['...TTTTTTTTT.C..',
      '..TTTTTTTTTTT.C.',
      '..TTETTTETTT.C..',
      '..TTTTTTTTTT..C.',
      '..TTTTMTTTTT.C..',
      '...TTTTTTTT..CC.',
      '...TTTTTTTT..CC.',
      '..TTTTTTTTTT.CC.',
      '.TTTTTTTTTTT.CC.',
      '.TTTTTTTTTTT.C..',
      '.TTTTTTTTTTT.C..',
      '..TTTTTTTTTT.C..',
      '..TTTTTTTTTT....',
      '..TTTT..TTTT....',
      '..TTTT..TTTT....',
      '.DTTTT..TTTTD...'])

make('spider',
     {'B': '#3A2C4E', 'D': '#2A1F3A', 'E': '#FF5A5F', 'R': '#B967FF'},
     ['.D..........D...',
      '..D...DBD...D...',
      '..D..DBBBD..D...',
      '...DDBBBBBD.D...',
      '..DDBBBBBBBDD...',
      '..DBBEBEBEBBD...',
      '..DBBBBBBBBBD...',
      '.DDBBBRRBBBDD...',
      'D.DBBBBBBBD.D...',
      'D..DBBBBBD..D...',
      '..D.DBBBD.D.....',
      '....DBBBD.......',
      '...D.DBD.D......',
      '.....D.D........',
      '....D...D.......',
      '...D.....D......'])

make('lich',
     {'S': '#E8E4D8', 'D': '#B8B2A4', 'E': '#7FE3B0', 'R': '#4A2C6E', 'Y': '#FFD34D'},
     ['....Y.Y.Y.Y.....',
      '....YYYYYYY.....',
      '...SSSSSSSSS....',
      '..SSSSSSSSSSS...',
      '..SSESSSSESS....',
      '..SSSSSSSSSS....',
      '...SSDSSDSS.....',
      '...SSSSSSSS.....',
      '....SSSSSS..R...',
      '...RRRRRRRR.R...',
      '..RRRRRRRRRRR...',
      '..RRRRRRRRRR....',
      '..RRRRRRRRRR....',
      '..RRRRRRRRRR....',
      '..RRRR..RRRR....',
      '..RRRR..RRRR....'])

make('kraken',
     {'P': '#6E4A9E', 'D': '#57379B', 'E': '#FFD34D'},
     ['....PPPPPPPP....',
      '...PPPPPPPPPP...',
      '..PPPPPPPPPPPP..',
      '..PPEPPPEPPPP...',
      '..PPPPPPPPPPPP..',
      '..PPPPPPPPPPPP..',
      '..PPPPPPPPPPPP..',
      '...PPPPPPPPPP...',
      '..PP.PPPPP.PP...',
      '..PP..PPP..PP...',
      '.PP...PPP...PP..',
      '.PP...PPP...PP..',
      'PP....PP.....PP.',
      'P.....PP......P.',
      '.D....PP....D...',
      '......DD........'])

make('giant',
     {'I': '#9FD8F0', 'D': '#6FB4DC', 'W': '#FFFFFF', 'E': '#2A5A8C'},
     ['...W.WWWW.W.....',
      '....IIIIIIII....',
      '....IDIIIIID....',
      '....IEIIIIEI....',
      '....IIIIIIII....',
      '.....IIIIII.....',
      '...WWIIIIIWW....',
      '..IIIIDDDIII....',
      '..IIIIDDDIII....',
      '..IIIIDDDIII....',
      '..IIIIDDDIII....',
      '..IIIIIIIIII....',
      '...IIIIIIII.....',
      '...IIII.IIII....',
      '...IIII.IIII....',
      '..DIII..IIID....'])

make('demon',
     {'R': '#B03A3A', 'D': '#8C2B2B', 'H': '#3A2020', 'E': '#FFD34D', 'M': '#E8E4D8', 'W': '#2E1818'},
     ['.H..........H...',
      '.HH...RRRR..HH..',
      '..HH.RRRRRR.HH..',
      '...HRRRRRRRRH...',
      '....RREERREE....',
      '....RRRRRRRR....',
      '.....RMMMMR.....',
      '....RRRRRRRR....',
      '..WRRRRRRRRRW...',
      '..RRRRDRRRRR....',
      '..RRRRRRRRRR....',
      '..RRRRRRRRRR....',
      '..RRRRRRRRRR....',
      '..RRRR..RRRR....',
      '..RRRR..RRRR....',
      '.DDRR..RRDD.....'])

make('dragon',
     {'G': '#4E8C3F', 'D': '#39702E', 'B': '#D9C27E', 'E': '#FFD34D', 'W': '#2E4A28'},
     ['..W........W....',
      '..WW......WW....',
      '..WWW.GGG.WW....',
      '..WWWGGGGGWW....',
      '..GGGGGGGGGG....',
      '..GGEGGGGGGG....',
      '..GGGGGGGGGG....',
      '..GGBBBBBBGG....',
      '..GGBBBBBBGG....',
      '..GGGGGGGGGG....',
      '...GGGGGGGG.....',
      '...GG.GG.GG.....',
      '..GG....GG.G....',
      '..GG....GG.G....',
      '.GG.....GG..G...',
      '........GG......'])

# ---------------------------------------------------------------- новые боссы (v1.7)
make('alchemist',
     {'G': '#5E9C3F', 'D': '#487A2F', 'K': '#FFD8A8', 'F': '#BEE8FF', 'P': '#7CFF6B', 'T': '#7A5230', 'E': '#FFD34D', 'A': '#8C6E4E', 'M': '#2E4A20'},
     ['.............T..',
      '............TT..',
      '..G.GGGGG..FFF..',
      '..GGGGGGG..FPF..',
      '..GGEKKKGG.FPF..',
      '..GGGGGGGG.FPF..',
      '...GGMMGG..FDF..',
      '...GGGGGGG.FFF..',
      '..GGGGGGGGG..F..',
      '..GGAAAAAGG.....',
      '..GGAAAAAGG.....',
      '..GGAAAAAGG.....',
      '...GGGGGGG......',
      '...GGGGGGG......',
      '...GG...GG......',
      '..DGG...GGD.....'])

make('pirate',
     {'H': '#2A2A34', 'K': '#E8B08A', 'E': '#1E1E28', 'C': '#7A2E3A', 'G': '#E8C26A', 'S': '#C6D4E4', 'B': '#3A2A1E', 'W': '#E8E4D8', 'M': '#6E4628', 'D': '#17110D'},
     ['...HHHHHHH......',
      '..HHHHHHHHH.....',
      '.HHWWHHHHHHH..S.',
      '...KKKKKKKK..S..',
      '..KKEKKKKKK.S...',
      '..KKKKKKKKM.S...',
      '...KKKKKKK.SS...',
      '...CCCCCCCG.....',
      '..CCCCCCCCCG....',
      '..CCCCCCCCC.....',
      '..CCGGGCCGG.....',
      '..CCCCCCCCC.....',
      '...CCCCCCC......',
      '...BBB.BBB......',
      '...BBB.BBB......',
      '..DBBB.BBBB.....'])

make('deathknight',
     {'A': '#3E4A5E', 'S': '#6E7F96', 'W': '#DDE4EE', 'E': '#FF5A5F', 'R': '#7A2A3A', 'B': '#C6D4E4', 'T': '#5A3A22', 'D': '#2A3342'},
     ['..W.........BB..',
      '..WW........BB..',
      '..WWAAAAAAAA.B..',
      '..WASSSSSSA..B..',
      '..WASEESEEA..B..',
      '..WASSSSSSA..B..',
      '...DDSSSSDD..B..',
      '...RRRDDRRA.TT..',
      '..RRRRDDRRAA....',
      '..RRRAADAAAA....',
      '..RRRAADAAAA....',
      '..RRRAAAAAAA....',
      '...RAAAAAAAA....',
      '...AAA..AAA.....',
      '...AAA..AAA.....',
      '..DAAA..AAAD....'])

make('elemental',
     {'F': '#FF9F43', 'Y': '#FFD34D', 'R': '#B03A3A', 'W': '#FFF8E8', 'D': '#8C4A2B'},
     ['......R.........',
      '.....RRR..R.....',
      '....RRFRR.RR....',
      '....RFFFRRFR....',
      '...RRFFFFFFRR...',
      '...RFFYYYYFFR...',
      '..RRFFYYYYFFRR..',
      '..RFFWWYYWWFFR..',
      '..RFFYYYYYYFFR..',
      '..RRFYYYYYYFRR..',
      '...RFFFYYFFFR...',
      '...RRFFFFFFRR...',
      '....RRFRRFRR....',
      '....RRR..RRR....',
      '...DRR....RRD...',
      '...DD......DD...'])

make('minotaur',
     {'B': '#8C5E3A', 'D': '#6E4628', 'W': '#E8E4D8', 'E': '#FF5A5F', 'G': '#E8C26A', 'M': '#3A2A1C', 'L': '#5A3A28'},
     ['..WW........WW..',
      '..WWW......WWW..',
      '...WWBBBBBBWW...',
      '....BBBBBBBB....',
      '....BEBBBBEB....',
      '....BBBBBBBB....',
      '.....BMMMMB.....',
      '.....BMGMGB.....',
      '....BBBBBBBB....',
      '...BBBBBBBBBB...',
      '..BBBBLLLLBBBB..',
      '..BBBBLLLLBBBB..',
      '..BBBBLLLLBBBB..',
      '...BBBB..BBBB...',
      '...BBB....BBB...',
      '..DBBB....BBBD..'])

make('witch',
     {'P': '#5A4A7E', 'D': '#443860', 'S': '#9CB878', 'E': '#FFD34D', 'O': '#7FE3B0', 'T': '#7A5230', 'B': '#2E3A26'},
     ['.......PP.......',
      '......PPPP..O...',
      '.....PPPPPP.O...',
      '..BBBBBBBBBB.O..',
      '....SSSSSS...O..',
      '....SESSSES..O..',
      '....SSSSSS...O..',
      '.....SSSS....T..',
      '....PPPPPP...T..',
      '...PPPPPPPP..T..',
      '..PPPPPPPPPP.T..',
      '..PPPPPPPPPP.T..',
      '..PPPPPPPPPP.T..',
      '...PPPPPPPP..T..',
      '...PP....PP..T..',
      '..DPP....PPD.T..'])

print('done')
