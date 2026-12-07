#!/usr/bin/env python3
"""Генератор SVG-карточек тем для README (docs/theme-*.svg).

Каждая карточка — стилизованный мокап панели Chat RPG в палитре темы
(палитры совпадают с themes.css). Перегенерация: python3 docs/generate_theme_cards.py
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))

# палитры — синхронизированы с themes.css
THEMES = {
    'classic': dict(
        green='#4AD07E',
        bg=('#110D18', 0.80), border=('#E9C46A', 0.35), glow=None,
        gold='#E9C46A', gold_hi='#FFE3A0', ink='#F6EFE2', muted='#A99F8C',
        hp=('#FF8A8E', '#8E0F17'), red='#E5484D', radius=16,
        title_font='Georgia, serif', body_font='Arial, sans-serif',
        title_style='gradient', scan=False, pixel=False,
    ),
    'pixel': dict(
        green='#6CCE4E',
        bg=('#141A12', 0.92), border=('#0A0D08', 1.0), glow=None,
        gold='#FFC94D', gold_hi='#FFEFAF', ink='#E8F0D8', muted='#9FB07E',
        hp=('#E8503A', '#C23A28'), red='#E8503A', radius=0,
        title_font="'Courier New', monospace", body_font="'Courier New', monospace",
        title_style='flat', scan=False, pixel=True,
    ),
    'neon': dict(
        green='#05F2C9',
        bg=('#040812', 0.82), border=('#00F0FF', 0.40), glow=('cyan', 0.35),
        gold='#00F0FF', gold_hi='#9FF8FF', ink='#E8FBFF', muted='#6E93A8',
        hp=('#FF2A6A', '#B31247'), red='#FF2A6A', radius=16,
        title_font='Arial, sans-serif', body_font='Arial, sans-serif',
        title_style='glow', scan=False, pixel=False,
    ),
    'parchment': dict(
        green='#3E7D3A',
        bg=('#F7F0DE', 0.94), border=('#A0522D', 0.45), glow=None,
        gold='#A0522D', gold_hi='#C8763F', ink='#3A2A18', muted='#8A7355',
        hp=('#D9534F', '#A02B25'), red='#B3382E', radius=16,
        title_font='Georgia, serif', body_font='Arial, sans-serif',
        title_style='flat', scan=False, pixel=False,
    ),
    'terminal': dict(
        green='#00FF41',
        bg=('#020A04', 0.90), border=('#00FF41', 0.35), glow=None,
        gold='#00FF41', gold_hi='#B8FFC9', ink='#C8FFD1', muted='#4E9E5F',
        hp=('#FF4141', '#A81414'), red='#FF4141', radius=4,
        title_font="'Courier New', monospace", body_font="'Courier New', monospace",
        title_style='glow', scan=True, pixel=False,
    ),
}

W, H = 420, 660
CX = 20          # отступ карточек
CW = 380         # ширина карточки
PAD = 16

TOP = [
    ('🥇', 'ProstoMax', 'воин', 'ур. 5'),
    ('🥈', 'NightOwl', 'маг', 'ур. 4'),
    ('🥉', 'Мария', 'жрец', 'ур. 4'),
]
FEED = [
    ('k-boss', '👺 Тролль-великан получил 240 урона!'),
    ('k-level', '⬆ NightOwl достиг 4 уровня!'),
]


def esc(s):
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


def card(t, y, h, extra_filter=''):
    bg_c, bg_o = t['bg'], t['bg_o']
    b_c, b_o = t['border_c'], t['border_o']
    r = t['radius']
    out = []
    if t['pixel']:
        out.append(f'<rect x="{CX+5}" y="{y+5}" width="{CW}" height="{h}" fill="#000" opacity="0.5"/>')
    out.append(
        f'<rect x="{CX}" y="{y}" width="{CW}" height="{h}" rx="{r}" fill="{bg_c}" fill-opacity="{bg_o}" '
        f'stroke="{b_c}" stroke-opacity="{b_o}" stroke-width="{3 if t["pixel"] else 1}"/>'
    )
    if t['pixel']:
        out.append(f'<rect x="{CX+6}" y="{y+6}" width="{CW-12}" height="{h-12}" fill="none" stroke="{t["gold"]}" stroke-width="2"/>')
    return ''.join(out)


def text(x, y, s, size, fill, font, weight='400', extra=''):
    return f'<text x="{x}" y="{y}" font-family="{font}" font-size="{size}" font-weight="{weight}" fill="{fill}" {extra}>{esc(s)}</text>'


def hp_bar(t, x, y, w, pct):
    h = 20
    r = 0 if t['pixel'] else 10
    c1, c2 = t['hp']
    out = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="#000" fill-opacity="0.5" '
           f'stroke="{"#0A0D08" if t["pixel"] else "#FFF"}" stroke-opacity="{1 if t["pixel"] else 0.14}" stroke-width="{2 if t["pixel"] else 1}"/>']
    fw = int((w - 4) * pct)
    if t['pixel']:
        out.append(f'<pattern id="pxhp" width="16" height="{h}" patternUnits="userSpaceOnUse">'
                   f'<rect width="8" height="{h}" fill="{c1}"/><rect x="8" width="8" height="{h}" fill="{c2}"/></pattern>')
        fill, extra = 'url(#pxhp)', ''
    else:
        gid = f'hp-{t["name"]}'
        out.append(f'<linearGradient id="{gid}" x1="0" y1="0" x2="0" y2="1">'
                   f'<stop offset="0" stop-color="{c1}"/><stop offset="1" stop-color="{c2}"/></linearGradient>')
        fill, extra = f'url(#{gid})', ''
    out.append(f'<rect x="{x+2}" y="{y+2}" width="{fw}" height="{h-4}" rx="{max(0, r-2)}" fill="{fill}" {extra}/>')
    if not t['pixel']:
        out.append(f'<rect x="{x+2}" y="{y+2}" width="{fw}" height="{(h-4)//2}" rx="{r-2}" fill="#FFF" opacity="0.18"/>')
    out.append(text(x + w / 2, y + 14.5, '❤ 122 / 323', 12.5, t['ink'], t['body_font'], '700', 'text-anchor="middle"'))
    return ''.join(out)


def render(name):
    t = dict(THEMES[name])
    t['name'] = name
    t['bg_c'], t['bg_o'] = t['bg']
    t['border_c'], t['border_o'] = t['border']
    s = []
    s.append(f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">')
    s.append(f'<defs><filter id="soft" x="-20%" y="-20%" width="140%" height="140%">'
             f'<feDropShadow dx="0" dy="6" stdDeviation="10" flood-color="#000" flood-opacity="0.35"/></filter></defs>')
    if t['glow']:
        col, op = t['glow']
        gcol = '#00F0FF' if col == 'cyan' else '#000'
        s.append(f'<filter id="ng" x="-40%" y="-40%" width="180%" height="180%">'
                 f'<feDropShadow dx="0" dy="0" stdDeviation="6" flood-color="{gcol}" flood-opacity="{op}"/></filter>')

    s.append(f'<g filter="{"url(#soft)" if not t["pixel"] and not t["glow"] else ""}">')

    # ---- шапка
    s.append(card(t, 16, 56))
    s.append(f'<rect x="{CX+12}" y="{16+12}" width="32" height="32" rx="{0 if t["pixel"] else 10}" '
             f'fill="{t["gold"]}" fill-opacity="{0.14 if not t["pixel"] else 0}" stroke="{t["gold"]}" '
             f'stroke-opacity="{0.9 if t["pixel"] else 0.5}" stroke-width="{2 if t["pixel"] else 1}"/>')
    s.append(text(CX + 20, 40, '⚔', 17, t['gold_hi'], t['body_font'], '700'))
    ttl = text(CX + 56, 45, 'Chat RPG', 21, t['gold'], t['title_font'], '700',
               extra=f'filter="url(#ng)"' if t['glow'] else '')
    if t['title_style'] == 'gradient':
        s.append(f'<linearGradient id="ttl" x1="0" y1="0" x2="0" y2="1">'
                 f'<stop offset="0" stop-color="{t["gold_hi"]}"/><stop offset="1" stop-color="{t["gold"]}"/></linearGradient>')
        ttl = text(CX + 56, 45, 'Chat RPG', 21, 'url(#ttl)', t['title_font'], '700')
    s.append(ttl)
    s.append(text(CX + CW - 14, 38, 'героев: 12', 12, t['muted'], t['body_font'], '400', 'text-anchor="end"'))
    s.append(f'<circle cx="{CX+CW-14}" cy="52" r="5" fill="{t["green"] if "green" in t else "#4AD07E"}"/>'
             f'<circle cx="{CX+CW-14}" cy="52" r="5" fill="none" stroke="#4AD07E" stroke-opacity="0.5"><animate attributeName="r" values="5;9" dur="2s" repeatCount="indefinite"/><animate attributeName="stroke-opacity" values="0.5;0" dur="2s" repeatCount="indefinite"/></circle>')

    # ---- босс
    by = 84
    s.append(card(t, by, 208))
    bc, bo = t['bg']
    s.append(f'<rect x="{CX+1}" y="{by+1}" width="{CW-2}" height="80" rx="{t["radius"]-1 if t["radius"] else 0}" fill="{t["red"]}" fill-opacity="0.10"/>')
    s.append(f'<rect x="{CX+14}" y="{by+14}" width="56" height="56" rx="{0 if t["pixel"] else 14}" '
             f'fill="{t["red"]}" fill-opacity="0.22" stroke="{t["red"]}" stroke-opacity="0.6" stroke-width="{2 if t["pixel"] else 1}"/>')
    s.append(text(CX + 42, by + 52, '👺', 30, t['ink'], t['body_font'], '400', 'text-anchor="middle"'))
    s.append(text(CX + 84, by + 26, 'РЕЙД-БОСС', 10, t['red'], t['body_font'], '800', 'letter-spacing="2"'))
    s.append(text(CX + 84, by + 50, 'Тролль-великан', 21, '#FFDCDC' if name in ('classic', 'neon') else t['ink'], t['title_font'], '700'))
    s.append(text(CX + 84, by + 68, '⏳ 2:41 · бойцов: 6', 12, t['muted'], t['body_font']))
    s.append(hp_bar(t, CX + 14, by + 90, CW - 28, 0.62))
    medals = ['🥇', '🥈', '🥉']
    for i, (m, nm, dmg) in enumerate([('🥇', 'ProstoMax', '148'), ('🥈', 'NightOwl', '96'), ('🥉', 'xX_Kotik_Xx', '54')]):
        yy = by + 128 + i * 24
        s.append(text(CX + 16, yy, medals[i], 13, t['ink'], t['body_font']))
        s.append(text(CX + 40, yy, nm, 13.5, t['ink'], t['body_font'], '600'))
        s.append(text(CX + CW - 16, yy, dmg, 13, t['gold'], t['body_font'], '700', 'text-anchor="end"'))
    s.append(text(CX + CW / 2, by + 196, 'Пиши в чат  !удар  и  !навык', 12, t['muted'], t['body_font'], '400', 'text-anchor="middle"'))

    # ---- герои
    ty = 304
    s.append(card(t, ty, 148))
    s.append(text(CX + 16, ty + 26, '🏆 Герои', 16.5, t['gold'], t['title_font'], '700'))
    for i, (m, nm, cls, lvl) in enumerate(TOP):
        yy = ty + 52 + i * 28
        s.append(text(CX + 16, yy, str(i + 1) if False else m, 13, t['muted'], t['body_font']))
        s.append(text(CX + 42, yy, nm, 13.5, t['ink'], t['body_font'], '600'))
        s.append(text(CX + 46 + 9 * len(nm), yy, cls, 11.5, t['muted'], t['body_font']))
        s.append(text(CX + CW - 16, yy, lvl, 13, t['gold'], t['body_font'], '700', 'text-anchor="end"'))

    # ---- летопись
    fy = 464
    s.append(card(t, fy, 176))
    s.append(text(CX + 16, fy + 26, '📜 Летопись', 16.5, t['gold'], t['title_font'], '700'))
    colors = {'k-boss': t['red'], 'k-level': t['gold']}
    for i, (kind, txt) in enumerate(FEED):
        yy = fy + 56 + i * 30
        s.append(f'<rect x="{CX+14}" y="{yy-16}" width="3" height="20" fill="{colors[kind]}"/>')
        s.append(text(CX + 26, yy, txt, 12.5, t['ink'], t['body_font']))
    s.append(f'<rect x="{CX+14}" y="{fy+86}" width="3" height="20" fill="{t["muted"]}"/>')
    s.append(text(CX + 26, fy + 100, '🎲 Голосование через 3:12', 12.5, t['muted'], t['body_font']))

    s.append('</g>')

    if t['scan']:
        s.append('<pattern id="scan" width="4" height="4" patternUnits="userSpaceOnUse">'
                 '<rect width="4" height="2" fill="#000" opacity="0.18"/></pattern>')
        s.append(f'<rect width="{W}" height="{H}" fill="url(#scan)"/>')

    s.append('</svg>')
    return '\n'.join(s)


for name in THEMES:
    svg = render(name)
    path = os.path.join(HERE, f'theme-{name}.svg')
    with open(path, 'w') as f:
        f.write(svg)
    print('ok', path, len(svg), 'байт')
