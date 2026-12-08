"""Generate the extension icons (pure Python, no dependencies).

IsItAI: a rounded indigo tile with a white question mark.
Run: python3 tools/make_icons.py
"""
import math, struct, zlib
from pathlib import Path

BG_TOP = (99, 102, 241)   # indigo-500
BG_BOT = (67, 56, 202)    # indigo-700
FG = (255, 255, 255)

def png(width, height, rows):
    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + bytes(r) for r in rows)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))

def clamp01(x): return max(0.0, min(1.0, x))

def render(size):
    s = size
    radius = s * 0.22
    # Question mark geometry (in unit coordinates)
    cx, cy, r = 0.5, 0.40, 0.17          # hook arc centre and radius
    stroke = 0.075 * s                   # stroke half-width in pixels (scaled below)
    rows = []
    for y in range(s):
        row = []
        for x in range(s):
            px, py = x + 0.5, y + 0.5
            # tile coverage (rounded square)
            qx = min(max(px, radius), s - radius); qy = min(max(py, radius), s - radius)
            d = math.hypot(px - qx, py - qy)
            a = clamp01(radius - d + 0.5)
            # vertical gradient background
            t = py / s
            bg = tuple(BG_TOP[i] * (1 - t) + BG_BOT[i] * t for i in range(3))
            # question mark coverage
            ux, uy = px / s, py / s
            cov = 0.0
            # arc: from 150° (left) over the top to -20° (right, going down), angles measured with y down
            ang = math.degrees(math.atan2(uy - cy, ux - cx))  # -180..180, 0 = right, -90 = up
            dist_ring = abs(math.hypot(ux - cx, uy - cy) - r) * s
            on_arc = (-180 <= ang <= 35) or (ang >= 150)
            if on_arc:
                cov = max(cov, clamp01(stroke - dist_ring + 0.5))
            # stem: from arc end (angle 35°) curving down to the centre-bottom of the hook
            ax, ay = cx + r * math.cos(math.radians(35)), cy + r * math.sin(math.radians(35))
            bx, by = 0.5, 0.66
            vx, vy = bx - ax, by - ay
            tt = clamp01(((ux - ax) * vx + (uy - ay) * vy) / (vx * vx + vy * vy))
            dist_stem = math.hypot(ux - (ax + tt * vx), uy - (ay + tt * vy)) * s
            cov = max(cov, clamp01(stroke - dist_stem + 0.5))
            # dot
            dist_dot = math.hypot(ux - 0.5, uy - 0.80) * s
            cov = max(cov, clamp01(stroke * 1.15 - dist_dot + 0.5))
            col = tuple(bg[i] * (1 - cov) + FG[i] * cov for i in range(3))
            row += [int(col[0]), int(col[1]), int(col[2]), int(255 * a)]
        rows.append(row)
    return png(s, s, rows)

out = Path(__file__).resolve().parent.parent / "extension" / "icons"
out.mkdir(parents=True, exist_ok=True)
for size in (16, 32, 48, 128):
    (out / f"icon-{size}.png").write_bytes(render(size))
    print("wrote", out / f"icon-{size}.png")
