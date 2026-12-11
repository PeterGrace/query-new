from engine import *

# 12 x 12 unit grid, 1 unit = 2px at 24px. Live area 1..11. Centerlines on .5.
I = {}
CAT = {}


def icon(name, cat):
    def deco(fn):
        I[name] = fn
        CAT[name] = cat
        return fn
    return deco


R2 = 2 ** 0.5

# ---------- Query ----------
@icon('ask', 'Query')
def _():
    # chat bubble with a small sparkle: asking Query. Deliberately not the Q mark.
    # mini version of `sparkle`: four bars meeting tip to tip around a hollow centre
    spark = union(spike((6, 2.5), (6, 4.5), point_b=False), spike((6, 7.5), (6, 5.5), point_b=False),
                  spike((3.25, 5), (5.5, 5), point_b=False), spike((8.75, 5), (6.5, 5), point_b=False))
    return union(bubble(), spark)


@icon('search', 'Query')
def _():
    lens = circle(1, 1, 8.5, 8.5)
    e = 4.75 + 3.25 / R2  # mid-stroke on the lens, so the handle stays joined to the round edge
    handle = clip(seg((6, 6), (10.6, 10.6)), (e, e), (-1 / R2, -1 / R2))
    return union(lens, handle)


@icon('sparkle', 'Query')
def _():
    # four separate bars meeting tip to tip around a hollow centre, like the Q's segments
    big = union(spike((5.5, 2), (5.5, 6), point_b=False), spike((5.5, 11), (5.5, 7), point_b=False),
                spike((1, 6.5), (5, 6.5), point_b=False), spike((10, 6.5), (6, 6.5), point_b=False))
    small = union(spike((9.5, 1.25), (9.5, 4.75)), spike((7.75, 3), (11.25, 3)))
    return union(big, small)


@icon('agent', 'Query')
def _():
    head = ring(2, 3, 10, 10.5)
    antenna = vbar(5.5, 1, 3)
    eyes = union(sq(4, 6, 1, 1.5), sq(7, 6, 1, 1.5))
    return union(head, antenna, eyes)


@icon('insight', 'Query')
def _():
    bulb = ring(2.5, 1, 9.5, 7.5)
    return union(bulb, hbar(4, 8, 8.5), hbar(5, 7, 10), vbar(5.5, 3, 5.5))


@icon('table', 'Data')
def _():
    return union(ring(1, 2, 11, 10), hbar(2, 10, 5), vbar(5.5, 6, 9))


@icon('chart-bar', 'Data')
def _():
    axis = path([(1.5, 1), (1.5, 10.5), (11, 10.5)])
    return union(axis, vbar(4, 6, 9), vbar(6.5, 2.5, 9), vbar(9, 4.5, 9))


@icon('chart-line', 'Data')
def _():
    axis = path([(1.5, 1), (1.5, 10.5), (11, 10.5)])
    line = path([(3.5, 8.5), (6, 6), (7.5, 7.5), (10.5, 4.5)])
    return union(axis, line)


@icon('chart-pie', 'Data')
def _():
    # a true octagon (the brand's circle) with two radii that reach the rim, so it reads as a slice
    r = path([(4, 1.5), (8, 1.5), (10.5, 4), (10.5, 8), (8, 10.5), (4, 10.5), (1.5, 8), (1.5, 4)], closed=True)
    radii = union(vbar(5.5, 2, 6.5), hbar(5.5, 10, 5.5))
    return union(r, radii)


@icon('dashboard', 'Data')
def _():
    return union(ring(1, 1, 11, 11), vbar(5, 2, 10), hbar(6, 10, 5.5))


@icon('dimension', 'Data')
def _():
    return union(cbar((4, 1.5), (4, 10.5)), cbar((8, 1.5), (8, 10.5)), cbar((1.5, 4), (10.5, 4)), cbar((1.5, 8), (10.5, 8)))


@icon('measure', 'Data')
def _():
    return path([(9.5, 2.5), (2.5, 2.5), (6, 6), (2.5, 9.5), (9.5, 9.5)])


@icon('trend-up', 'Data')
def _():
    line = path([(1, 9), (3.5, 6.5), (5, 8), (10, 3)])
    head = path([(7, 2.5), (10.5, 2.5), (10.5, 6)])
    return union(line, head)


@icon('trend-down', 'Data')
def _():
    line = path([(1, 3), (3.5, 5.5), (5, 4), (10, 9)])
    head = path([(7, 9.5), (10.5, 9.5), (10.5, 6)])
    return union(line, head)


@icon('filter', 'Data')
def _():
    return union(cbar((1, 2.5), (11, 2.5)), cbar((3, 6), (9, 6)), cbar((5, 9.5), (7, 9.5)))


@icon('sort', 'Data')
def _():
    up = union(vbar(3, 2.71, 10.5), path([(1, 4.5), (3.5, 2), (6, 4.5)]))
    down = union(vbar(8, 1.5, 9.29), path([(6, 7.5), (8.5, 10), (11, 7.5)]))
    return union(up, down)


@icon('code', 'Data')
def _():
    return union(path([(4.5, 2.5), (1.5, 6), (4.5, 9.5)]) if False else path([(4.5, 3), (1.5, 6), (4.5, 9)]),
                 path([(7.5, 3), (10.5, 6), (7.5, 9)]))


@icon('terminal', 'Data')
def _():
    return union(ring(1, 2, 11, 10), path([(3.5, 4.5), (5, 6), (3.5, 7.5)]), hbar(6, 9, 7))


@icon('layers', 'Data')
def _():
    top = path([(6, 1.5), (9.5, 5), (6, 8.5), (2.5, 5)], closed=True)
    under = path([(2, 7.5), (6, 11.5 - 0.5), (10, 7.5)])
    return union(top, under)


@icon('schema', 'Data')
def _():
    a = ring(1, 1, 6, 5)
    b = ring(6.5, 7, 11, 11)
    link = path([(3.5, 5), (3.5, 9), (6.5, 9)])
    return union(a, b, link)


@icon('sync', 'Data')
def _():
    a = path([(2.5, 8), (2.5, 2.5), (7.29, 2.5)])
    ah = path([(6.5, 1), (8, 2.5), (6.5, 4)])
    b = path([(9.5, 4), (9.5, 9.5), (4.71, 9.5)])
    bh = path([(5.5, 8), (4, 9.5), (5.5, 11)])
    return union(a, ah, b, bh)


@icon('plug', 'Data')
def _():
    prongs = union(vbar(4, 1, 3), vbar(7, 1, 3))
    body = path([(2.5, 3.5), (9.5, 3.5), (9.5, 6), (7, 8.5), (5, 8.5), (2.5, 6)], closed=True)
    cord = vbar(5.5, 9, 11)
    return union(prongs, body, cord)


# ---------- Content ----------
@icon('file', 'Content')
def _():
    # bigger dog-ear so the folded corner survives at 16px
    page = path([(2.5, 1.5), (5.5, 1.5), (9.5, 5.5), (9.5, 10.5), (2.5, 10.5)], closed=True)
    fold = path([(5.5, 2), (5.5, 5.5), (9, 5.5)])
    return union(page, fold)


@icon('paper', 'Content')
def _():
    page = ring(2, 1, 10, 11)
    # three text lines, evenly spaced inside the page, ends cut like the other standalone bars
    return union(page, cbar((4, 4), (8, 4)), cbar((4, 6), (8, 6)), cbar((4, 8), (6.5, 8)))


@icon('folder', 'Content')
def _():
    return path([(1.5, 2.5), (5, 2.5), (6.5, 4), (10.5, 4), (10.5, 9.5), (1.5, 9.5)], closed=True)


@icon('book', 'Content')
def _():
    return union(ring(2, 1, 10, 11), vbar(4, 2, 10), hbar(5, 8, 3.5), hbar(5, 9, 7.5))


@icon('calendar', 'Content')
def _():
    body = ring(1, 2, 11, 11)
    band = hbar(2, 10, 4.5)
    tabs = union(vbar(3.5, 1, 3), vbar(7.5, 1, 3))
    day = sq(6.5, 7, 1.5, 1.5)
    return union(body, band, tabs, day)


@icon('clock', 'Content')
def _():
    return union(circle(1, 1, 11, 11), path([(5.5, 3.5), (5.5, 6.5), (8.5, 6.5)]))


@icon('history', 'Content')
def _():
    r = path([(4.5, 2.5), (9.5, 2.5), (9.5, 9.5), (2.5, 9.5), (2.5, 4.71)])
    head = path([(1, 5.5), (2.5, 4), (4, 5.5)])
    hands = union(vbar(5.5, 4.5, 7), hbar(6.5, 8, 6))
    return union(r, head, hands)


@icon('test', 'Status')
def _():
    flask = path([(4.5, 1.5), (4.5, 5), (1.75, 10.5), (10.25, 10.5), (7.5, 5), (7.5, 1.5)])
    lip = hbar(3, 9, 1)
    liquid = hbar(3.4, 8.6, 7.5)
    return union(flask, lip, liquid)


@icon('bell', 'Status')
def _():
    dome = path([(2.5, 8.5), (2.5, 3), (9.5, 3), (9.5, 8.5)])
    base = hbar(1, 11, 8.5)
    knob = vbar(5.5, 1, 2.5)
    clap = hbar(5, 7, 10)
    return union(dome, base, knob, clap)


@icon('warning', 'Status')
def _():
    tri = path([(6, 1.5), (10.75, 10.5), (1.25, 10.5)], closed=True)
    return union(tri, vbar(5.5, 4.5, 7.5), sq(5.5, 8, 1, 1))


@icon('info', 'Status')
def _():
    rim = path([(4, 1.5), (8, 1.5), (10.5, 4), (10.5, 8), (8, 10.5), (4, 10.5), (1.5, 8), (1.5, 4)], closed=True)
    return union(rim, sq(5.5, 3.5, 1, 1), vbar(5.5, 5.5, 8.5))


@icon('help', 'Status')
def _():
    # octagon rim (the brand circle) around a 3x5-cell question mark; cells meet at corners like the Q
    rim = path([(4, 1.5), (8, 1.5), (10.5, 4), (10.5, 8), (8, 10.5), (4, 10.5), (1.5, 8), (1.5, 4)], closed=True)
    rows = ['111', '001', '010', '000', '010']
    q = union(*[sq(4.5 + i, 3.5 + j, 1, 1) for j, r in enumerate(rows) for i, b in enumerate(r) if b == '1'])
    return union(rim, q)


@icon('error', 'Status')
def _():
    oct_ = path([(4, 1.5), (8, 1.5), (10.5, 4), (10.5, 8), (8, 10.5), (4, 10.5), (1.5, 8), (1.5, 4)], closed=True)
    return union(oct_, seg((4.25, 4.25), (7.75, 7.75)), seg((7.75, 4.25), (4.25, 7.75)))


# ---------- People ----------
@icon('user', 'People')
def _():
    head = circle(3.5, 1, 8.5, 6)
    body = path([(2, 11), (2, 8.5), (10, 8.5), (10, 11)])
    return union(head, body)


@icon('users', 'People')
def _():
    # second person sits higher and to the right with a full head, so both read at 16px
    head = circle(1, 2, 6, 7)
    body = path([(1, 11), (1, 9.5), (6.5, 9.5), (6.5, 11)])
    head2 = circle(6.5, 1, 11, 5.5)
    body2 = path([(8, 7.5), (11, 7.5), (11, 11)])
    return union(head, body, head2, body2)


@icon('share', 'People')
def _():
    box_ = path([(4, 4.5), (1.5, 4.5), (1.5, 10.5), (10.5, 10.5), (10.5, 4.5), (8, 4.5)])
    shaft = vbar(5.5, 1.71, 7.5)
    head = path([(3.5, 3.5), (6, 1), (8.5, 3.5)])
    return union(box_, shaft, head)


@icon('link', 'People')
def _():
    l = path([(5, 3.5), (1.5, 3.5), (1.5, 8.5), (5, 8.5)])
    r = path([(7, 3.5), (10.5, 3.5), (10.5, 8.5), (7, 8.5)])
    return union(l, r, hbar(4, 8, 5.5))


@icon('send', 'People')
def _():
    plane = path([(1.5, 1.5), (10.5, 6), (1.5, 10.5), (3.5, 6)], closed=True)
    return union(plane, hbar(3.5, 7, 5.5))


@icon('comment', 'People')
def _():
    return union(bubble(), cbar((4, 4), (8, 4)), cbar((4, 6), (6.5, 6)))


@icon('minus', 'Actions')
def _():
    return cbar((2, 6), (10, 6))


@icon('close', 'Actions')
def _():
    return union(cbar((2.5, 2.5), (9.5, 9.5)), cbar((9.5, 2.5), (2.5, 9.5)))


@icon('check', 'Actions')
def _():
    return path([(1.5, 6.5), (4.5, 9.5), (10.5, 3.5)])


@icon('chevron-right', 'Actions')
def _():
    return path([(4.5, 2.5), (8, 6), (4.5, 9.5)])


@icon('chevron-left', 'Actions')
def _():
    return path([(7.5, 2.5), (4, 6), (7.5, 9.5)])


@icon('chevron-down', 'Actions')
def _():
    return path([(2.5, 4.5), (6, 8), (9.5, 4.5)])


@icon('chevron-up', 'Actions')
def _():
    return path([(2.5, 7.5), (6, 4), (9.5, 7.5)])


@icon('arrow-right', 'Actions')
def _():
    return union(hbar(1.5, 9.29, 5.5), path([(6.5, 2.5), (10, 6), (6.5, 9.5)]))


@icon('arrow-left', 'Actions')
def _():
    return union(hbar(2.71, 10.5, 5.5), path([(5.5, 2.5), (2, 6), (5.5, 9.5)]))


@icon('arrow-up', 'Actions')
def _():
    return union(vbar(5.5, 2.71, 10.5), path([(2.5, 5.5), (6, 2), (9.5, 5.5)]))


@icon('arrow-down', 'Actions')
def _():
    return union(vbar(5.5, 1.5, 9.29), path([(2.5, 6.5), (6, 10), (9.5, 6.5)]))


@icon('external', 'Actions')
def _():
    frame = path([(5, 2.5), (2.5, 2.5), (2.5, 9.5), (9.5, 9.5), (9.5, 7)])
    diag = seg((5.5, 6.5), (9.5, 2.5))
    head = path([(6.5, 2), (10, 2), (10, 5.5)])
    return union(frame, diag, head)


@icon('menu', 'Actions')
def _():
    return union(cbar((2, 3), (10, 3)), cbar((2, 6), (10, 6)), cbar((2, 9), (10, 9)))


@icon('more', 'Actions')
def _():
    return union(sq(1.5, 5.25, 1.5), sq(5.25, 5.25, 1.5), sq(9, 5.25, 1.5))


@icon('settings', 'Actions')
def _():
    r = ring(2.5, 2.5, 9.5, 9.5)
    teeth = union(vbar(5.5, 1, 2.5), vbar(5.5, 9.5, 11), hbar(1, 2.5, 5.5), hbar(9.5, 11, 5.5))
    diag = union(seg((8.2, 8.2), (10, 10)), seg((3.8, 3.8), (2, 2)), seg((8.2, 3.8), (10, 2)), seg((3.8, 8.2), (2, 10)))
    return union(r, teeth, diag, sq(5, 5, 2))


@icon('sliders', 'Actions')
def _():
    lines = union(cbar((1, 3), (4, 3)), cbar((6, 3), (11, 3)), cbar((1, 6), (7, 6)), cbar((9, 6), (11, 6)),
                  cbar((1, 9), (3, 9)), cbar((5, 9), (11, 9)))
    knobs = union(cbar((5, 1.5), (5, 4.5)), cbar((8, 4.5), (8, 7.5)), cbar((4, 7.5), (4, 10.5)))
    return union(lines, knobs)


@icon('copy', 'Actions')
def _():
    back = path([(1.5, 7), (1.5, 1.5), (7, 1.5)])
    front = ring(4, 4, 11, 11)
    return union(back, front)


@icon('download', 'Actions')
def _():
    shaft = vbar(5.5, 1, 7.29)
    head = path([(3, 5), (6, 8), (9, 5)])
    tray = path([(1.5, 8), (1.5, 10.5), (10.5, 10.5), (10.5, 8)])
    return union(shaft, head, tray)


@icon('upload', 'Actions')
def _():
    shaft = vbar(5.5, 2.21, 8)
    head = path([(3, 4.5), (6, 1.5), (9, 4.5)])
    tray = path([(1.5, 8), (1.5, 10.5), (10.5, 10.5), (10.5, 8)])
    return union(shaft, head, tray)


@icon('edit', 'Actions')
def _():
    # eraser end top-right, sharpened tip bottom-left (same direction as the pencil in the Query app)
    body = path([(8, 1.5), (10.5, 4), (4.5, 10), (1.5, 10.5), (2, 7.5)], closed=True)
    return union(body, seg((6.2, 3.6), (8.4, 5.8)), seg((2.6, 7.1), (4.9, 9.4)))


@icon('trash', 'Actions')
def _():
    lid = hbar(1, 11, 2.5)
    knob = hbar(4.5, 7.5, 1)
    body = path([(2.5, 4.5), (2.5, 10.5), (9.5, 10.5), (9.5, 4.5)])
    return union(lid, knob, body, vbar(4.75, 5, 9), vbar(6.25, 5, 9))


@icon('lock', 'Actions')
def _():
    shackle = path([(3.5, 5), (3.5, 1.5), (8.5, 1.5), (8.5, 5)])
    body = ring(2, 5, 10, 11)
    return union(shackle, body, sq(5.5, 7.5, 1, 1.5))


@icon('eye', 'Actions')
def _():
    lid = path([(1, 6), (3.5, 3.5), (8.5, 3.5), (11, 6), (8.5, 8.5), (3.5, 8.5)], closed=True)
    return union(lid, sq(5, 5, 2))


@icon('bookmark', 'Actions')
def _():
    return path([(2.5, 1.5), (9.5, 1.5), (9.5, 10.5), (6, 7), (2.5, 10.5)], closed=True)


@icon('home', 'Actions')
def _():
    house = path([(6, 1.5), (10.5, 6), (10.5, 10.5), (1.5, 10.5), (1.5, 6)], closed=True)
    return union(house, sq(5.25, 7, 1.5, 3.5))


@icon('play', 'Actions')
def _():
    return path([(3, 1.5), (10, 6), (3, 10.5)], closed=True)


@icon('expand', 'Actions')
def _():
    return union(path([(1.5, 4.5), (1.5, 1.5), (4.5, 1.5)]), path([(7.5, 1.5), (10.5, 1.5), (10.5, 4.5)]),
                 path([(10.5, 7.5), (10.5, 10.5), (7.5, 10.5)]), path([(4.5, 10.5), (1.5, 10.5), (1.5, 7.5)]))


@icon('sidebar', 'Actions')
def _():
    return union(ring(1, 2, 11, 10), vbar(4, 3, 9))


@icon('database', 'Data')
def _():
    # a cylinder: flattened-octagon lid, straight sides, two curved bands
    lid = path([(4, 1.5), (8, 1.5), (10, 3), (8, 4.5), (4, 4.5), (2, 3)], closed=True)
    sides = union(vbar(1.5, 3, 9), vbar(9.5, 3, 9))
    mid = path([(2, 6), (4, 7.5), (8, 7.5), (10, 6)])
    bottom = path([(2, 9), (4, 10.5), (8, 10.5), (10, 9)])
    return union(lid, sides, mid, bottom)


@icon('check-circle', 'Status')
def _():
    tick = union(seg((3.4, 6.1), (5.6, 8.3)), seg((4.9, 8.3), (8.9, 4.3)))
    return union(circle(1, 1, 11, 11), tick)


@icon('plus', 'Actions')
def _():
    return union(cbar((6, 2), (6, 10)), cbar((2, 6), (10, 6)))


@icon('view-list', 'Actions')
def _():
    bullets = union(oct_solid(1.25, 2, 3.25, 4, 0.5), oct_solid(1.25, 5, 3.25, 7, 0.5), oct_solid(1.25, 8, 3.25, 10, 0.5))
    return union(bullets, cbar((4.5, 3), (10.5, 3)), cbar((4.5, 6), (10.5, 6)), cbar((4.5, 9), (10.5, 9)))


@icon('view-grid', 'Actions')
def _():
    # outline frame split into four equal panes, same family as dashboard and table
    return union(ring(1, 1, 11, 11), vbar(5.5, 2, 10), hbar(2, 10, 5.5))


@icon('sidebar-close', 'Actions')
def _():
    return union(ring(1, 2, 11, 10), vbar(4, 3, 9), path([(8.75, 3.75), (6.5, 6), (8.75, 8.25)]))


@icon('sidebar-open', 'Actions')
def _():
    return union(ring(1, 2, 11, 10), vbar(4, 3, 9), path([(6.25, 3.75), (8.5, 6), (6.25, 8.25)]))


@icon('drag', 'Actions')
def _():
    # six grip dots, same dot as `more`
    return union(*[sq(x, y, 1.5) for x in (4, 6.5) for y in (2.25, 5.25, 8.25)])


@icon('compass', 'Content')
def _():
    rim = path([(4, 1.5), (8, 1.5), (10.5, 4), (10.5, 8), (8, 10.5), (4, 10.5), (1.5, 8), (1.5, 4)], closed=True)
    needle = path([(8.25, 3.75), (6.9, 6.9), (3.75, 8.25), (5.1, 5.1)], closed=True)
    return union(rim, needle)


@icon('chevrons-up', 'Actions')
def _():
    return union(path([(3, 5.5), (6, 2.5), (9, 5.5)]), path([(3, 9.5), (6, 6.5), (9, 9.5)]))


@icon('chevrons-down', 'Actions')
def _():
    return union(path([(3, 2.5), (6, 5.5), (9, 2.5)]), path([(3, 6.5), (6, 9.5), (9, 6.5)]))


@icon('image', 'Content')
def _():
    frame = ring(1, 1, 11, 11)
    mountain = path([(2, 8.5), (5, 5.5), (9.4, 9.9)])
    sun = Point(8, 4).buffer(0.75, quad_segs=32)
    return union(frame, mountain, sun)


@icon('mic', 'People')
def _():
    capsule = path([(5, 1.5), (7, 1.5), (8, 2.5), (8, 5.5), (7, 6.5), (5, 6.5), (4, 5.5), (4, 2.5)], closed=True)
    holder = path([(1.5, 4.5), (1.5, 6.5), (3.5, 8.5), (8.5, 8.5), (10.5, 6.5), (10.5, 4.5)])
    stem = vbar(5.5, 9, 10)
    base = cbar((4, 10.5), (8, 10.5))
    return union(capsule, holder, stem, base)


@icon('thumbs-up', 'People')
def _():
    hand = path([(4, 5), (6, 1.5), (7.5, 2.5), (7, 5), (10.5, 5), (9.5, 10.5), (4, 10.5)], closed=True)
    cuff = vbar(1.5, 5, 11)
    return union(hand, cuff)


@icon('thumbs-down', 'People')
def _():
    from shapely import affinity
    return affinity.scale(I['thumbs-up'](), xfact=1, yfact=-1, origin=(0, 6))



@icon('chevrons-up-down', 'Actions')
def _():
    return union(path([(3.5, 4.5), (6, 2), (8.5, 4.5)]), path([(3.5, 7.5), (6, 10), (8.5, 7.5)]))


@icon('compose', 'Query')
def _():
    # new chat: open page with a pencil, tip bottom-left like `edit`
    frame = path([(5.5, 1.5), (1.5, 1.5), (1.5, 10.5), (10.5, 10.5), (10.5, 6.5)])
    pen = path([(9, 1.5), (10.5, 3), (6.5, 7), (5, 7.5), (5.5, 6)], closed=True)
    return union(frame, pen)


@icon('app', 'Content')
def _():
    return union(ring(1, 2, 11, 10), hbar(2, 10, 4.5))


def bubble():
    return path([(1.5, 1.5), (10.5, 1.5), (10.5, 8.5), (4, 8.5), (1.5, 11)], closed=True)


def _digit(ch, x, y, c=1.0):
    """3x5 cell digits; cells meet at corners like the Q's segments."""
    rows = {'1': ['01', '11', '01', '01', '01'], '2': ['111', '001', '111', '100', '111'], '3': ['111', '001', '011', '001', '111']}[ch]
    return union(*[sq(x + i * c, y + j * c, c, c) for j, r in enumerate(rows) for i, b in enumerate(r) if b == '1'])


def _h(n):
    H = union(vbar(1, 2, 10), vbar(5, 2, 10), hbar(2, 5, 5.5))
    return union(H, _digit(n, 7.5, 5))


@icon('text', 'Editor')
def _():
    return union(cbar((2, 3), (10, 3)), cbar((2, 6), (10, 6)), cbar((2, 9), (7, 9)))


@icon('heading-1', 'Editor')
def _():
    return union(vbar(1, 2, 10), vbar(5, 2, 10), hbar(2, 5, 5.5), _digit('1', 8.5, 5))


@icon('heading-2', 'Editor')
def _():
    return _h('2')


@icon('heading-3', 'Editor')
def _():
    return _h('3')


@icon('list-ordered', 'Editor')
def _():
    one = union(sq(1, 1.5, 1, 1), vbar(2, 1, 5))
    two = union(hbar(1, 4, 6.5), vbar(3, 7.5, 8.5), hbar(1, 4, 8.5), vbar(1, 9.5, 10.5), hbar(1, 4, 10.5))
    return union(one, two, cbar((5.5, 3), (11, 3)), cbar((5.5, 8.5), (11, 8.5)))


@icon('quote', 'Editor')
def _():
    def mark(x):
        box_ = union(hbar(x, x + 3, 3), vbar(x, 3, 6.5), hbar(x, x + 3, 5.5), vbar(x + 2, 3, 7.5))
        tail = seg((x + 2.5, 7), (x + 0.75, 9.25))
        return union(box_, tail)
    return union(mark(1.5), mark(6.5))


@icon('import', 'Actions')
def _():
    box_ = path([(4, 4.5), (1.5, 4.5), (1.5, 10.5), (10.5, 10.5), (10.5, 4.5), (8, 4.5)])
    shaft = vbar(5.5, 1, 7.29)
    head = path([(4, 6), (6, 8), (8, 6)])
    return union(box_, shaft, head)



@icon('tag', 'Content')
def _():
    t = path([(1.5, 1.5), (6, 1.5), (10.5, 6), (6, 10.5), (1.5, 6)], closed=True)
    return union(t, sq(3.5, 3.5, 1.5))


@icon('share-nodes', 'People')
def _():
    nodes = union(oct_solid(7.5, 0.75, 11, 4.25, 1), oct_solid(1, 4.25, 4.5, 7.75, 1), oct_solid(7.5, 7.75, 11, 11.25, 1))
    links = union(seg((4.2, 5.3), (7.8, 3.3)), seg((4.2, 6.7), (7.8, 8.7)))
    return union(nodes, links)


@icon('shield-check', 'Status')
def _():
    shield = path([(6, 1), (10.5, 2.5), (10.5, 6.5), (6, 11), (1.5, 6.5), (1.5, 2.5)], closed=True)
    tick = union(seg((3.7, 5.9), (5.4, 7.6)), seg((4.7, 7.6), (8.3, 4.0)))
    return union(shield, tick)


@icon('comment-off', 'People')
def _():
    return union(bubble(), seg((0.8, 0.8), (11.2, 11.2)))


@icon('swap', 'Actions')
def _():
    top = union(hbar(1.5, 9.29, 3), path([(8, 1.5), (10, 3.5), (8, 5.5)]))
    bottom = union(hbar(2.71, 10.5, 8), path([(4, 6.5), (2, 8.5), (4, 10.5)]))
    return union(top, bottom)


@icon('repeat', 'Actions')
def _():
    top = union(path([(1.5, 6.5), (1.5, 3.5), (9.29, 3.5)]), path([(8, 1.5), (10, 3.5), (8, 5.5)]))
    bottom = union(path([(10.5, 5.5), (10.5, 8.5), (2.71, 8.5)]), path([(4, 6.5), (2, 8.5), (4, 10.5)]))
    return union(top, bottom)


@icon('rocket', 'Content')
def _():
    body = path([(10.5, 1.5), (10.5, 4.5), (6, 9), (3, 6), (7.5, 1.5)], closed=True)
    fin1 = path([(4, 4.5), (2, 4.5), (1, 5.5)])
    fin2 = path([(7.5, 8), (7.5, 10), (6.5, 11)])
    flame = seg((1.4, 10.6), (3.4, 8.6))
    return union(body, fin1, fin2, flame, sq(7.25, 3.75, 1.5))


@icon('megaphone', 'Content')
def _():
    cone = path([(1.5, 4), (5, 4), (10.5, 1.5), (10.5, 10.5), (5, 8), (1.5, 8)], closed=True)
    handle = path([(3, 8), (3, 10.5), (5.5, 10.5)])
    return union(cone, handle)


@icon('funnel', 'Data')
def _():
    return path([(1.5, 1.5), (10.5, 1.5), (7, 5), (7, 10.5), (5, 9), (5, 5)], closed=True)


@icon('inbox', 'Content')
def _():
    # tray with a dipped rim, angled top like the octagon
    box_ = path([(4, 1.5), (8, 1.5), (10.5, 4), (10.5, 10.5), (1.5, 10.5), (1.5, 4)], closed=True)
    rim = union(hbar(2, 5, 6), vbar(4, 6, 9), hbar(4, 8, 8), vbar(7, 6, 9), hbar(7, 10, 6))
    return union(box_, rim)

# ---------- generic set (round 3) ----------
RIM = [(4, 1.5), (8, 1.5), (10.5, 4), (10.5, 8), (8, 10.5), (4, 10.5), (1.5, 8), (1.5, 4)]


def _undo():
    head = path([(4, 2), (2, 4), (4, 6)])
    body = path([(2.71, 4), (10, 4), (10, 9.5), (5, 9.5)])
    return union(head, body)


@icon('undo', 'Actions')
def _():
    return _undo()


@icon('redo', 'Actions')
def _():
    return mirror_x(_undo())


@icon('minimize', 'Actions')
def _():
    return union(path([(1.5, 4.5), (4.5, 4.5), (4.5, 1.5)]), path([(7.5, 1.5), (7.5, 4.5), (10.5, 4.5)]),
                 path([(10.5, 7.5), (7.5, 7.5), (7.5, 10.5)]), path([(4.5, 10.5), (4.5, 7.5), (1.5, 7.5)]))


def _lens():
    lens = circle(1, 1, 9, 9)
    e = 5 + 3.5 / R2  # mid-stroke on the lens, so the handle stays joined to the round edge
    handle = clip(seg((6.5, 6.5), (10.8, 10.8)), (e, e), (-1 / R2, -1 / R2))
    return union(lens, handle)


@icon('zoom-in', 'Actions')
def _():
    return union(_lens(), cbar((3.5, 5), (6.5, 5)), cbar((5, 3.5), (5, 6.5)))


@icon('zoom-out', 'Actions')
def _():
    return union(_lens(), cbar((3.5, 5), (6.5, 5)))


@icon('pin', 'Actions')
def _():
    cap = cbar((3, 1.5), (9, 1.5))
    body = path([(4.5, 2), (4.5, 5), (2.5, 7.5), (9.5, 7.5), (7.5, 5), (7.5, 2)])
    needle = vbar(5.5, 8, 11)
    return union(cap, body, needle)


@icon('star', 'Actions')
def _():
    import math
    pts = []
    for k in range(10):
        r = 5 if k % 2 == 0 else 2.2
        a = -math.pi / 2 + k * math.pi / 5
        pts.append((6 + r * math.cos(a), 6.4 + r * math.sin(a)))
    return path(pts, closed=True)


@icon('flag', 'Actions')
def _():
    pole = vbar(2, 1, 11)
    cloth = path([(3, 2), (10, 2), (8, 4.5), (10, 7), (3, 7)], closed=True)
    return union(pole, cloth)


@icon('archive', 'Actions')
def _():
    lid = hbar(1, 11, 1.5)
    body = path([(2, 3.5), (2, 10.5), (10, 10.5), (10, 3.5)])
    return union(lid, body, cbar((4.5, 6), (7.5, 6)))


@icon('eye-off', 'Actions')
def _():
    lid = path([(1, 6), (3.5, 3.5), (8.5, 3.5), (11, 6), (8.5, 8.5), (3.5, 8.5)], closed=True)
    return union(lid, sq(5, 5, 2), cbar((1.5, 1.5), (10.5, 10.5)))


@icon('unlock', 'Actions')
def _():
    shackle = path([(3.5, 5), (3.5, 1.5), (8.5, 1.5), (8.5, 3)])
    return union(shackle, ring(2, 5, 10, 11), sq(5.5, 7.5, 1, 1.5))


@icon('paperclip', 'Actions')
def _():
    return path([(6.5, 4.5), (6.5, 8.5), (4, 8.5), (4, 1.5), (9, 1.5), (9, 10.5), (2, 10.5), (2, 4)])


@icon('more-vertical', 'Actions')
def _():
    return union(sq(5.25, 1.5, 1.5), sq(5.25, 5.25, 1.5), sq(5.25, 9, 1.5))


@icon('arrow-up-right', 'Actions')
def _():
    return union(seg((2, 10), (9.5, 2.5)), path([(4.5, 2), (10, 2), (10, 7.5)]))


@icon('pause', 'Actions')
def _():
    return union(cbar((4, 2), (4, 10)), cbar((8, 2), (8, 10)))


@icon('stop', 'Actions')
def _():
    return ring(2, 2, 10, 10)


@icon('sidebar-right', 'Actions')
def _():
    return mirror_x(union(ring(1, 2, 11, 10), vbar(4, 3, 9)))


@icon('clipboard', 'Actions')
def _():
    board = path([(4, 2.5), (2.5, 2.5), (2.5, 10.5), (9.5, 10.5), (9.5, 2.5), (8, 2.5)])
    clip_ = cbar((4.5, 1.5), (7.5, 1.5))
    return union(board, clip_, cbar((4.5, 5.5), (7.5, 5.5)), cbar((4.5, 8), (6.5, 8)))


# System
@icon('sun', 'System')
def _():
    core = path([(5, 4), (7, 4), (8, 5), (8, 7), (7, 8), (5, 8), (4, 7), (4, 5)], closed=True)
    rays = union(cbar((6, 0.75), (6, 2.5)), cbar((6, 9.5), (6, 11.25)), cbar((0.75, 6), (2.5, 6)), cbar((9.5, 6), (11.25, 6)),
                 cbar((2.2, 2.2), (3.3, 3.3)), cbar((9.8, 2.2), (8.7, 3.3)), cbar((2.2, 9.8), (3.3, 8.7)), cbar((9.8, 9.8), (8.7, 8.7)))
    return union(core, rays)


@icon('moon', 'System')
def _():
    return crescent(6, 6, 4.5, 8.5, 3.5, 3.6)


@icon('monitor', 'System')
def _():
    return union(ring(1, 1.5, 11, 8.5), vbar(5.5, 8.5, 10), cbar((3.5, 10.5), (8.5, 10.5)))


@icon('globe', 'System')
def _():
    rim = path(RIM, closed=True)
    inner = path([(5, 2), (7, 2), (8, 3.5), (8, 8.5), (7, 10), (5, 10), (4, 8.5), (4, 3.5)], closed=True)
    return union(rim, inner, hbar(2, 10, 5.5))


@icon('keyboard', 'System')
def _():
    keys = union(sq(3, 4.5, 1, 1), sq(5.5, 4.5, 1, 1), sq(8, 4.5, 1, 1), sq(3, 7, 1, 1), sq(8, 7, 1, 1))
    return union(ring(1, 3, 11, 9.5), keys, cbar((4.75, 7.5), (7.25, 7.5)))


@icon('log-in', 'System')
def _():
    door = path([(7, 1.5), (10.5, 1.5), (10.5, 10.5), (7, 10.5)])
    return union(door, hbar(1.5, 7.29, 5.5), path([(5.5, 3.5), (8, 6), (5.5, 8.5)]))


@icon('log-out', 'System')
def _():
    door = path([(5, 1.5), (1.5, 1.5), (1.5, 10.5), (5, 10.5)])
    return union(door, hbar(4.5, 9.29, 5.5), path([(7.5, 3.5), (10, 6), (7.5, 8.5)]))


@icon('key', 'System')
def _():
    bow = path([(2.5, 3.5), (4.5, 3.5), (6, 5), (6, 7), (4.5, 8.5), (2.5, 8.5), (1, 7), (1, 5)], closed=True)
    return union(bow, hbar(6, 11, 5.5), vbar(8.5, 6.5, 8.5), vbar(10, 6.5, 8))


@icon('credit-card', 'System')
def _():
    return union(ring(1, 2.5, 11, 9.5), hbar(2, 10, 4.5), cbar((3, 7.25), (5.5, 7.25)))


@icon('building', 'System')
def _():
    windows = union(sq(4, 3, 1, 1), sq(7, 3, 1, 1), sq(4, 5.5, 1, 1), sq(7, 5.5, 1, 1))
    return union(ring(2, 1, 10, 11), windows, sq(5.25, 8, 1.5, 2))


@icon('cloud', 'System')
def _():
    return path([(3, 9.5), (1.5, 8), (1.5, 6.5), (3, 5), (4, 5), (4, 4), (5.5, 2.5), (7.5, 2.5), (9, 4), (9, 5),
                 (10.5, 6.5), (10.5, 8), (9, 9.5)], closed=True)


@icon('loader', 'System')
def _():
    return union(cbar((6, 0.75), (6, 3)), cbar((6, 9), (6, 11.25)), cbar((0.75, 6), (3, 6)), cbar((9, 6), (11.25, 6)),
                 cbar((2.2, 2.2), (3.8, 3.8)), cbar((9.8, 2.2), (8.2, 3.8)), cbar((2.2, 9.8), (3.8, 8.2)), cbar((9.8, 9.8), (8.2, 8.2)))


# People / Status / Data / Content
@icon('user-plus', 'People')
def _():
    head = circle(1.5, 1, 6.5, 6)
    body = path([(1, 11), (1, 8.5), (7, 8.5), (7, 11)])
    return union(head, body, cbar((8, 4), (11, 4)), cbar((9.5, 2.5), (9.5, 5.5)))


@icon('mail', 'People')
def _():
    return union(ring(1, 2, 11, 10), path([(2.5, 3.5), (6, 7), (9.5, 3.5)]))


@icon('bell-off', 'Status')
def _():
    return union(I['bell'](), cbar((1.5, 1.5), (10.5, 10.5)))


@icon('zap', 'Status')
def _():
    return path([(7, 1), (2.5, 7), (6, 7), (5, 11), (9.5, 5), (6, 5)], closed=True)


@icon('activity', 'Data')
def _():
    return path([(1, 6), (3, 6), (4.5, 2.5), (7.5, 9.5), (9, 6), (11, 6)])


@icon('target', 'Data')
def _():
    inner = path([(5, 3.5), (7, 3.5), (8.5, 5), (8.5, 7), (7, 8.5), (5, 8.5), (3.5, 7), (3.5, 5)], closed=True)
    return union(path(RIM, closed=True), inner, sq(5.5, 5.5, 1, 1))


@icon('percent', 'Data')
def _():
    return union(cbar((2.5, 9.5), (9.5, 2.5)), oct_solid(1.5, 1.5, 4.5, 4.5, 0.75), oct_solid(7.5, 7.5, 10.5, 10.5, 0.75))


@icon('currency', 'Data')
def _():
    s = path([(9, 3.5), (3, 3.5), (3, 6), (9, 6), (9, 8.5), (3, 8.5)])
    return union(s, vbar(5.5, 1, 3), vbar(5.5, 9, 11))


@icon('calculator', 'Data')
def _():
    keys = union(*[sq(x, y, 1, 1) for x in (4, 5.5, 7) for y in (6, 8)])
    return union(ring(2, 1, 10, 11), hbar(3.5, 8.5, 3), keys)


@icon('columns', 'Data')
def _():
    return union(ring(1, 1, 11, 11), vbar(4, 2, 10), vbar(7, 2, 10))


@icon('git-branch', 'Data')
def _():
    trunk = vbar(2.5, 1, 7.5)
    node_b = oct_solid(1.5, 8, 4.5, 11, 0.75)
    node_r = oct_solid(7.5, 1, 10.5, 4, 0.75)
    branch = path([(9, 4), (9, 6), (6, 9), (4.5, 9)])
    return union(trunk, node_b, node_r, branch)


@icon('folder-open', 'Content')
def _():
    back = path([(1.5, 9.5), (1.5, 2.5), (5, 2.5), (6.5, 4), (9.5, 4), (9.5, 5.5)])
    front = path([(3, 5.5), (11, 5.5), (9.5, 9.5), (1.5, 9.5)], closed=True)
    return union(back, front)


# ---------- gaps found in query-new (round 4) ----------
@icon('bold', 'Editor')
def _():
    return union(ring(2.5, 1.5, 8.5, 6.5), ring(2.5, 5.5, 9.5, 10.5), vbar(2.5, 1.5, 10.5))


@icon('italic', 'Editor')
def _():
    return union(cbar((5.5, 2), (10, 2)), cbar((2, 10), (6.5, 10)), seg((7.6, 2.4), (4.4, 9.6)))


@icon('strikethrough', 'Editor')
def _():
    top = path([(9, 2.5), (3, 2.5), (3, 5)])
    bottom = path([(9, 7), (9, 9.5), (3, 9.5)])
    return union(top, bottom, cbar((1.5, 6), (10.5, 6)))


@icon('highlighter', 'Editor')
def _():
    body = path([(7.5, 1.5), (10.5, 4.5), (6, 9), (3, 6)], closed=True)
    tip = path([(3, 6.5), (1.5, 9), (4.5, 9), (5.5, 8)])
    return union(body, tip, cbar((6.5, 10.5), (10.5, 10.5)))


@icon('list-checks', 'Editor')
def _():
    def tick(y):
        return union(seg((1.2, y), (2.4, y + 1.2)), seg((1.9, y + 1.2), (4.3, y - 1.2)))
    return union(tick(3), tick(8.5), cbar((5.5, 3), (11, 3)), cbar((5.5, 8.5), (11, 8.5)))


@icon('circle', 'Status')
def _():
    return path(RIM, closed=True)


@icon('circle-dot', 'Status')
def _():
    return union(path(RIM, closed=True), sq(5, 5, 2))


@icon('circle-minus', 'Status')
def _():
    return union(path(RIM, closed=True), cbar((4, 6), (8, 6)))


@icon('alert-circle', 'Status')
def _():
    return union(path(RIM, closed=True), vbar(5.5, 3.5, 6.5), sq(5.5, 7.5, 1, 1))


@icon('shield', 'Status')
def _():
    return path([(6, 1), (10.5, 2.5), (10.5, 6.5), (6, 11), (1.5, 6.5), (1.5, 2.5)], closed=True)


@icon('cloud-off', 'System')
def _():
    return union(I['cloud'](), cbar((1.5, 1.5), (10.5, 10.5)))


@icon('database-zap', 'Data')
def _():
    lid = path([(3, 1.5), (5.5, 1.5), (7.5, 3), (5.5, 4.5), (3, 4.5), (1.5, 3)], closed=True)
    sides = union(vbar(1, 3, 9), vbar(7, 3, 9))
    mid = path([(1.5, 6), (3, 7.5), (5.5, 7.5), (7.5, 6)])
    bottom = path([(1.5, 9), (3, 10.5), (5.5, 10.5), (7.5, 9)])
    bolt = path([(10.5, 4), (8.75, 7.25), (10.5, 7.25), (10, 10.5)])
    return union(lid, sides, mid, bottom, bolt)


@icon('snowflake', 'Data')
def _():
    arms = union(cbar((6, 1), (6, 11)), cbar((1.7, 3.5), (10.3, 8.5)), cbar((1.7, 8.5), (10.3, 3.5)))
    tips = union(path([(4.5, 1.75), (6, 3.25), (7.5, 1.75)]), path([(4.5, 10.25), (6, 8.75), (7.5, 10.25)]))
    return union(arms, tips)


@icon('comment-plus', 'People')
def _():
    return union(bubble(), cbar((4, 5), (8, 5)), cbar((6, 3), (6, 7)))


@icon('comment-help', 'People')
def _():
    rows = ['111', '001', '010', '000', '010']
    q = union(*[sq(4.5 + i, 2.5 + j, 1, 1) for j, r in enumerate(rows) for i, b in enumerate(r) if b == '1'])
    return union(bubble(), q)


@icon('move-horizontal', 'Actions')
def _():
    return union(hbar(2.21, 9.79, 5.5), path([(3.5, 4), (1.5, 6), (3.5, 8)]), path([(8.5, 4), (10.5, 6), (8.5, 8)]))


@icon('pin-off', 'Actions')
def _():
    return slashed(I['pin']())


@icon('reset', 'Actions')
def _():
    r = path([(4.5, 2.5), (9.5, 2.5), (9.5, 9.5), (2.5, 9.5), (2.5, 4.71)])
    head = path([(1, 5.5), (2.5, 4), (4, 5.5)])
    return union(r, head)


@icon('save', 'Actions')
def _():
    body = path([(1.5, 1.5), (8.5, 1.5), (10.5, 3.5), (10.5, 10.5), (1.5, 10.5)], closed=True)
    shutter = path([(3.5, 2), (3.5, 4), (7.5, 4), (7.5, 2)])
    label = cbar((4, 7.5), (8, 7.5))
    return union(body, shutter, label)


@icon('arrow-down-right', 'Actions')
def _():
    from shapely import affinity
    return affinity.scale(I['arrow-up-right'](), xfact=1, yfact=-1, origin=(0, 6))


@icon('arrow-up-left', 'Actions')
def _():
    return mirror_x(I['arrow-up-right']())


@icon('arrow-down-left', 'Actions')
def _():
    return mirror_x(I['arrow-down-right']())


# ---- added for the Lucide swap in query-new ----

@icon('ban', 'Status')
def _():
    return union(path(RIM, closed=True), seg((3.6, 3.6), (8.4, 8.4)))


@icon('bug', 'System')
def _():
    body = ring(3, 4.5, 9, 11)
    head = cbar((4.25, 2.5), (7.75, 2.5))
    legs = union(hbar(1, 3, 6), hbar(9, 11, 6), hbar(1, 3, 8.5), hbar(9, 11, 8.5))
    return union(body, head, legs, vbar(5.5, 6.5, 10))


@icon('circle-dashed', 'Status')
def _():
    pts = RIM + [RIM[0]]
    dashes = []
    for a, b in zip(pts, pts[1:]):
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = (dx * dx + dy * dy) ** 0.5
        k = 0.55 / L
        dashes.append(cbar((a[0] + dx * k, a[1] + dy * k), (b[0] - dx * k, b[1] - dy * k)))
    return union(*dashes)


@icon('monitor-x', 'System')
def _():
    return union(I['monitor'](), seg((4.6, 3.6), (7.4, 6.4)), seg((7.4, 3.6), (4.6, 6.4)))


@icon('pointer-click', 'Editor')
def _():
    # solid cursor: an outlined one this small loses its tip to the corner cuts
    arrow = Polygon([(4.5, 4.5), (11, 6.75), (7.75, 7.75), (6.75, 11)])
    rays = union(cbar((0.75, 5), (3, 5)), cbar((5, 0.75), (5, 3)), cbar((1.5, 1.5), (3.25, 3.25)),
                 cbar((8.75, 1.25), (7.25, 2.75)), cbar((1.25, 8.75), (2.75, 7.25)))
    return union(arrow, rays)


@icon('palette', 'Editor')
def _():
    rim = path([(4, 1.5), (8, 1.5), (10.5, 4), (10.5, 6.5), (8, 6.5), (6.5, 8), (6.5, 10.5), (4, 10.5), (1.5, 8), (1.5, 4)], closed=True)
    dots = union(sq(3.5, 5.25, 1.5), sq(4.5, 3, 1.5), sq(7, 3.25, 1.5))
    return union(rim, dots)


@icon('pencil-ruler', 'Editor')
def _():
    ruler = ring(1, 1, 5, 11)
    ticks = union(hbar(2, 3, 3.5), hbar(2, 3.5, 5.5), hbar(2, 3, 7.5))
    pencil = path([(7, 9), (7, 1.5), (10.5, 1.5), (10.5, 9), (8.75, 11)], closed=True)
    return union(ruler, ticks, pencil, hbar(7.5, 10, 4))


@icon('presentation', 'Content')
def _():
    top = cbar((0.75, 2), (11.25, 2))
    board = path([(1.5, 2.5), (1.5, 8), (10.5, 8), (10.5, 2.5)])
    stand = union(vbar(5.5, 8.5, 9.5), cbar((5.5, 9.5), (4, 11)), cbar((6.5, 9.5), (8, 11)))
    return union(top, board, stand)


@icon('shield-off', 'Status')
def _():
    return union(I['shield'](), cbar((1.5, 1.5), (10.5, 10.5)))


@icon('smartphone', 'System')
def _():
    return union(ring(3, 1, 9, 11), hbar(5, 7, 8.5))


@icon('tablet', 'System')
def _():
    return union(ring(1.5, 1, 10.5, 11), hbar(5, 7, 8.5))


@icon('unlink', 'People')
def _():
    l = path([(5, 3.5), (1.5, 3.5), (1.5, 8.5), (5, 8.5)])
    r = path([(7, 3.5), (10.5, 3.5), (10.5, 8.5), (7, 8.5)])
    ticks = union(cbar((6, 0.75), (6, 3)), cbar((6, 9), (6, 11.25)))
    return union(l, r, ticks)
