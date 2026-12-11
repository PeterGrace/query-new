"""Query segment-icon engine.

Construction rules lifted from the Query mark (Figma node 19:195):
- Every stroke is a bar of constant thickness t (1 grid unit).
- Where two strokes turn a corner they do NOT join: each bar is cut by a line
  through the inner corner point, perpendicular to the corner's bisector.
  The bars touch tip-to-tip at that single point, which leaves the outer
  corner chamfered (2 units on a 90 degree turn) and the inner corner sharp.
- Free ends are cut square.
- The Q tail: the bottom bar runs past the corner, steps down 45 degrees and
  lands on a square foot.
"""
import math
from shapely.geometry import Polygon, LineString, Point, box, MultiPolygon
from shapely.ops import unary_union
from shapely import affinity

T = 1.0  # stroke thickness in grid units
CHAMFER_ACUTE = True  # non-right corners: miter, then cut flat through the vertex
# Style B (Dec 2026): softer, easier to read at 16px.
PINCH = False         # True: right-angle corners split into two bars touching at the inner corner (the Q's cut)
CORNER_CUT = 1.0      # joined corners: size of the outer chamfer, in grid units
TIPPED_BARS = False   # True: standalone bars come to 45-degree points; False: square ends
ROUND = True          # closed convex octagons are drawn as true circles (or ellipses)
BIG = 50


def _unit(v):
    l = math.hypot(*v)
    return (v[0] / l, v[1] / l)


def _halfplane(point, normal):
    """Polygon for {p : (p - point) . normal <= 0}, large but finite."""
    nx, ny = normal
    tx, ty = -ny, nx
    px, py = point
    pts = [
        (px + tx * BIG, py + ty * BIG),
        (px - tx * BIG, py - ty * BIG),
        (px - tx * BIG - nx * BIG, py - ty * BIG - ny * BIG),
        (px + tx * BIG - nx * BIG, py + ty * BIG - ny * BIG),
    ]
    return Polygon(pts)


def _bar(a, b, ext_a, ext_b, t):
    d = _unit((b[0] - a[0], b[1] - a[1]))
    n = (-d[1] * t / 2, d[0] * t / 2)
    a2 = (a[0] - d[0] * ext_a, a[1] - d[1] * ext_a)
    b2 = (b[0] + d[0] * ext_b, b[1] + d[1] * ext_b)
    return Polygon([(a2[0] + n[0], a2[1] + n[1]), (b2[0] + n[0], b2[1] + n[1]),
                    (b2[0] - n[0], b2[1] - n[1]), (a2[0] - n[0], a2[1] - n[1])])


def _is_right_angle(prev, v, nxt):
    a = _unit((v[0] - prev[0], v[1] - prev[1]))
    b = _unit((nxt[0] - v[0], nxt[1] - v[1]))
    return abs(a[0] * b[0] + a[1] * b[1]) < 0.02


def _corner_cut(prev, v, nxt, t):
    """Return (inner_point, normal_toward_outer) for the pinch at vertex v."""
    a = _unit((v[0] - prev[0], v[1] - prev[1]))   # incoming dir
    b = _unit((nxt[0] - v[0], nxt[1] - v[1]))     # outgoing dir
    m = (a[0] - b[0], a[1] - b[1])               # toward outer corner
    ml = math.hypot(*m)
    if ml < 1e-9:
        return None  # straight through
    m = (m[0] / ml, m[1] / ml)
    # interior angle between -a and b
    cos_th = max(-1, min(1, -(a[0] * b[0] + a[1] * b[1])))
    th = math.acos(cos_th)
    dist = (t / 2) / math.sin(th / 2)
    inner = (v[0] - m[0] * dist, v[1] - m[1] * dist)
    return inner, m


def path(points, closed=False, t=T, caps=None):
    """Pinched polyline. caps: optional dict {0: cutspec, -1: cutspec} for free
    ends, where cutspec = (point, normal) half-plane to keep (p-point).n <= 0."""
    pts = list(points)
    if ROUND and closed and _is_convex_octagon(pts):
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        return circle(min(xs) - t / 2, min(ys) - t / 2, max(xs) + t / 2, max(ys) + t / 2, t)
    n = len(pts)
    segs = []
    count = n if closed else n - 1
    for i in range(count):
        a, b = pts[i], pts[(i + 1) % n]
        is_corner_a = closed or i > 0
        is_corner_b = closed or i < n - 2
        poly = _bar(a, b, 2 * t if is_corner_a else 0, 2 * t if is_corner_b else 0, t)
        for idx, is_c in ((i, is_corner_a), ((i + 1) % n, is_corner_b)):
            if not is_c:
                continue
            prev, v, nxt = pts[idx - 1], pts[idx], pts[(idx + 1) % n]
            if _is_right_angle(prev, v, nxt):
                cut = _corner_cut(prev, v, nxt, t)
                if cut is None:
                    continue
                inner, m = cut
                if PINCH:
                    poly = poly.intersection(_halfplane(inner, m))
                else:
                    # joined: both bars cut on the chamfer line, then trimmed to the outer corner
                    d = (t / 2) * math.sqrt(2) - CORNER_CUT / math.sqrt(2)
                    poly = poly.intersection(_halfplane((v[0] + m[0] * d, v[1] + m[1] * d), m))
                    ua = _unit((v[0] - prev[0], v[1] - prev[1]))
                    ub = _unit((nxt[0] - v[0], nxt[1] - v[1]))
                    O = (v[0] + (t / 2) * (ua[0] - ub[0]), v[1] + (t / 2) * (ua[1] - ub[1]))
                    poly = poly.intersection(_halfplane(O, ua)).intersection(_halfplane(O, (-ub[0], -ub[1])))
            else:
                if CHAMFER_ACUTE:
                    cut = _corner_cut(prev, v, nxt, t)
                    if cut is not None:
                        _, m = cut
                        poly = poly.intersection(_halfplane(v, m))
                a = _unit((v[0] - prev[0], v[1] - prev[1]))
                b = _unit((nxt[0] - v[0], nxt[1] - v[1]))
                w = (a[0] + b[0], a[1] + b[1])
                if math.hypot(*w) < 1e-9:
                    continue
                w = _unit(w)
                # incoming segment (vertex is its end b) keeps the side behind v
                if idx == (i + 1) % n:
                    poly = poly.intersection(_halfplane(v, w))
                else:
                    poly = poly.intersection(_halfplane(v, (-w[0], -w[1])))
        segs.append(poly)
    if caps:
        out = []
        for i, s in enumerate(segs):
            for k, (pt, nrm) in caps.items():
                if (k == 0 and i == 0) or (k == -1 and i == len(segs) - 1):
                    s = s.intersection(_halfplane(pt, nrm))
            out.append(s)
        segs = out
    return unary_union(segs) if len(segs) > 1 else segs[0]


def circle(x0, y0, x1, y1, t=T):
    """True circle (or ellipse) of stroke t; x0..x1, y0..y1 are OUTER bounds."""
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    rx, ry = (x1 - x0) / 2, (y1 - y0) / 2
    unit = Point(cx, cy).buffer(1, quad_segs=32)
    outer = affinity.scale(unit, rx, ry)
    inner = affinity.scale(unit, max(rx - t, 0.01), max(ry - t, 0.01))
    return outer.difference(inner)


def crescent(cx, cy, r, bx, by, br, t=T):
    """Outlined crescent: disk (cx, cy, r) minus disk (bx, by, br), stroked
    inward by t so r is the OUTER radius. Tips stay sharp, like the inner
    corners of the mark."""
    shape = Point(cx, cy).buffer(r, quad_segs=48).difference(Point(bx, by).buffer(br, quad_segs=48))
    return shape.difference(shape.buffer(-t, quad_segs=48))


def _is_convex_octagon(pts):
    if len(pts) != 8:
        return False
    sign = None
    for i in range(8):
        a, b, c = pts[i - 1], pts[i], pts[(i + 1) % 8]
        cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
        if abs(cross) < 1e-9:
            return False
        if sign is None:
            sign = cross > 0
        elif (cross > 0) != sign:
            return False
    return True


def ring(x0, y0, x1, y1, t=T):
    """Closed pinched rectangle; x0..x1 are OUTER bounds."""
    h = t / 2
    return path([(x0 + h, y0 + h), (x1 - h, y0 + h), (x1 - h, y1 - h), (x0 + h, y1 - h)], closed=True, t=t)


def qring(x0, y0, x1, y1, t=T):
    """The Query mark: ring whose bottom bar runs out into the stepped tail.
    Outer bounds x0..x1, y0..y1; the tail foot sits at y1..y1+t."""
    top = path([(x0 + t / 2, y1 - t / 2), (x0 + t / 2, y0 + t / 2), (x1 - t / 2, y0 + t / 2), (x1 - t / 2, y1 - t / 2)], t=t)
    # trim the open ends of the U to the same pinch the ring would have
    cut_l = _halfplane((x0 + t, y1 - t), (-1 / math.sqrt(2), 1 / math.sqrt(2)))
    cut_r = _halfplane((x1 - t, y1 - t), (1 / math.sqrt(2), 1 / math.sqrt(2)))
    top = top.intersection(cut_l).intersection(cut_r)
    tail = Polygon([(x0 + t, y1 - t), (x1 - t, y1 - t), (x1 - t, y1), (x1, y1), (x1, y1 + t),
                    (x1 - t, y1 + t), (x1 - 2 * t, y1), (x0 + 2 * t, y1)])
    return unary_union([top, tail])


def hbar(xa, xb, y, t=T):
    return box(xa, y, xb, y + t)


def vbar(x, ya, yb, t=T):
    return box(x, ya, x + t, yb)


def sq(x, y, w=T, h=None):
    return box(x, y, x + w, y + (h if h is not None else w))


def seg(a, b, t=T):
    """Free diagonal (or any) bar with square ends."""
    return _bar(a, b, 0, 0, t)


def clip(geom, point, normal):
    return geom.intersection(_halfplane(point, normal))


def union(*g):
    return unary_union([x for x in g if x is not None and not x.is_empty])


def to_path_d(geom, scale=2.0, nd=3):
    polys = []
    if isinstance(geom, Polygon):
        polys = [geom]
    elif hasattr(geom, 'geoms'):
        for g in geom.geoms:
            if isinstance(g, Polygon):
                polys.append(g)
            elif hasattr(g, 'geoms'):
                polys += [p for p in g.geoms if isinstance(p, Polygon)]
    out = []

    def clean(coords):
        pts = [(round(x * scale, nd), round(y * scale, nd)) for x, y in coords]
        i = 0
        guard = 0
        while len(pts) > 3 and guard < 10000:
            guard += 1
            n = len(pts)
            if i >= n:
                break
            a, b, c = pts[i - 1], pts[i], pts[(i + 1) % n]
            cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
            dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])
            if b == a or (abs(cross) < 0.02 and dot < 0) or (abs(cross) < 1e-6 and dot > 0):
                pts.pop(i)
                i = max(i - 1, 0)
                continue
            i += 1
        return pts

    def ring_d(coords):
        coords = clean(list(coords)[:-1])
        if len(coords) < 3 or abs(Polygon(coords).area) < 0.05:
            return ''
        s = []
        for i, (x, y) in enumerate(coords):
            x = int(x) if x == int(x) else x
            y = int(y) if y == int(y) else y
            s.append(("M" if i == 0 else "L") + f"{x} {y}")
        return "".join(s) + "Z"

    from shapely.geometry import JOIN_STYLE
    for p in polys:
        p = p.buffer(0)
        if p.is_empty:
            continue
        sub = [p] if isinstance(p, Polygon) else list(p.geoms)
        for q in sub:
            q = q.simplify(0.002)
            if q.area < 0.01:
                continue
            out.append(ring_d(q.exterior.coords))
            for hole in q.interiors:
                out.append(ring_d(hole.coords))
    return "".join(out)


def spike(a, b, t=T, point_a=True, point_b=True):
    """Bar from a to b whose ends come to a 90-degree point (segment-display tip).
    a/b are the tip points."""
    if not TIPPED_BARS:
        return _bar(a, b, 0, 0, t)
    d = _unit((b[0] - a[0], b[1] - a[1]))
    n = (-d[1], d[0])
    poly = _bar(a, b, 0, 0, t)
    for tip, sgn, on in ((a, 1, point_a), (b, -1, point_b)):
        if not on:
            continue
        for s2 in (1, -1):
            nrm = _unit((-sgn * d[0] + s2 * n[0], -sgn * d[1] + s2 * n[1]))
            poly = poly.intersection(_halfplane(tip, nrm))
    return poly

def slashed(base, a=(1.5, 1.5), b=(10.5, 10.5), gap=0.5, t=T):
    """An "off" icon: base with a slash from a to b, the base knocked out
    `gap` units on each side of the slash so the two never touch."""
    s = cbar(a, b, t)
    cut = base.difference(s.buffer(gap, join_style=2))
    parts = [p for p in getattr(cut, 'geoms', [cut]) if p.area > 0.15]
    return unary_union(parts + [s])


def mirror_x(geom, cx=6):
    return affinity.scale(geom, xfact=-1, yfact=1, origin=(cx, 0))


def cbar(a, b, t=T):
    """Standalone bar whose ends are cut at 45 degrees on both corners, like a Q segment."""
    return spike(a, b, t)


def oct_solid(x0, y0, x1, y1, c=1.0):
    """Solid block with all four corners cut at 45 degrees (the octagon of the Q ring)."""
    return Polygon([(x0 + c, y0), (x1 - c, y0), (x1, y0 + c), (x1, y1 - c), (x1 - c, y1), (x0 + c, y1), (x0, y1 - c), (x0, y0 + c)])
