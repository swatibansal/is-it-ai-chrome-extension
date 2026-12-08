"""Generate the extension icons (pure Python, no dependencies).

A rounded indigo tile with a white evidence tag and a check mark.
Run: python3 tools/make_icons.py
"""
import struct, zlib
from pathlib import Path

BG = (79, 70, 229)      # indigo-600
FG = (255, 255, 255)

def png(width, height, rows):
    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + bytes(r) for r in rows)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))

def render(size):
    s = size
    radius = s * 0.22
    rows = []
    for y in range(s):
        row = []
        for x in range(s):
            px, py = x + 0.5, y + 0.5
            # rounded square coverage
            cx = min(max(px, radius), s - radius); cy = min(max(py, radius), s - radius)
            d = ((px - cx) ** 2 + (py - cy) ** 2) ** 0.5
            a = max(0.0, min(1.0, radius - d + 0.5))
            # check mark: two strokes
            def seg(ax, ay, bx, by, w):
                ax, ay, bx, by = ax * s, ay * s, bx * s, by * s
                vx, vy = bx - ax, by - ay
                t = max(0, min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)))
                qx, qy = ax + t * vx, ay + t * vy
                return max(0.0, min(1.0, w * s - ((px - qx) ** 2 + (py - qy) ** 2) ** 0.5 + 0.5))
            w = 0.075
            m = max(seg(0.27, 0.52, 0.44, 0.69, w), seg(0.44, 0.69, 0.75, 0.33, w))
            r = BG[0] * (1 - m) + FG[0] * m
            g = BG[1] * (1 - m) + FG[1] * m
            b = BG[2] * (1 - m) + FG[2] * m
            row += [int(r), int(g), int(b), int(255 * a)]
        rows.append(row)
    return png(s, s, rows)

out = Path(__file__).resolve().parent.parent / "extension" / "icons"
out.mkdir(parents=True, exist_ok=True)
for size in (16, 32, 48, 128):
    (out / f"icon-{size}.png").write_bytes(render(size))
    print("wrote", out / f"icon-{size}.png")
