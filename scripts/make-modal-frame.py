#!/usr/bin/env python3
"""Repair public/art/ui_modal_frame.webp.

The original 456x456 frame was built as a 9-slice with 192px corners, but
each corner ornament (gold ring, cyan star, glow) extends past that square,
so CSS border-image-slice: 192 cut the inner quarter of every ring flat.
The slice also sat ~36px inside the bars' inner cyan edge, leaving a
transparent gap that showed the page background.

This script:
  1. Rebuilds the missing inner quarter of each ornament by 4-fold-copying
     its intact outward quadrant, writing only into the clipped region so
     existing art is not overwritten.
  2. Fills the inner hole with the modal panel color #121c1f, tucked under
     the inner cyan edge, so the frame sits flush on the panel.

Prints the recommended border-image-slice (214).
"""
from __future__ import annotations

import math
import sys
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC_DEFAULT = Path("/tmp/ui_modal_frame_orig.webp")
OUT = ROOT / "public" / "art" / "ui_modal_frame.webp"
PANEL = (0x12, 0x1C, 0x1F)

CENTERS = {
    "TL": (141.0, 127.0),
    "TR": (314.0, 127.0),
    "BL": (141.0, 328.0),
    "BR": (314.0, 328.0),
}
# Outward quadrant (sign of dx, dy) — the intact outer corner of each tile.
OUTDIR = {"TL": (-1, -1), "TR": (1, -1), "BL": (-1, 1), "BR": (1, 1)}
# Intact 192px tiles of the original 9-slice.
TILE = {
    "TL": (0, 0, 192, 192),
    "TR": (264, 0, 456, 192),
    "BL": (0, 264, 192, 456),
    "BR": (264, 264, 456, 456),
}
R_DISC = 72.0
FEATHER_RIM = 5.0
BLEND_CUT = 4.0  # also blend this many px just inside the old tile edge
SLICE = 214


def _premult(pix: np.ndarray) -> np.ndarray:
    v = pix.astype(np.float64, copy=True)
    a = v[3] / 255.0
    v[:3] *= a
    return v

def sample(a: np.ndarray, x: float, y: float) -> np.ndarray:
    h, w = a.shape[:2]
    if x < 0 or y < 0 or x > w - 1 or y > h - 1:
        return np.zeros(4, dtype=np.float64)
    x0 = int(math.floor(x)); y0 = int(math.floor(y))
    x1 = min(x0 + 1, w - 1); y1 = min(y0 + 1, h - 1)
    tx, ty = x - x0, y - y0
    c00, c10 = _premult(a[y0, x0]), _premult(a[y0, x1])
    c01, c11 = _premult(a[y1, x0]), _premult(a[y1, x1])
    v = (c00 * (1 - tx) * (1 - ty) + c10 * tx * (1 - ty)
         + c01 * (1 - tx) * ty + c11 * tx * ty)
    if v[3] > 1e-6:
        v[:3] = v[:3] * 255.0 / v[3]
    return v


def in_tile(name: str, x: float, y: float) -> bool:
    x0, y0, x1, y1 = TILE[name]
    return x0 <= x < x1 and y0 <= y < y1


def dist_to_tile_edge(name: str, x: float, y: float) -> float:
    """Positive inside the tile (distance to nearest inner/cut edge),
    negative outside."""
    x0, y0, x1, y1 = TILE[name]
    # distance to the two cut edges (the sides facing the hole / mid-bar)
    if name == "TL":
        return min(x1 - 1 - x, y1 - 1 - y)
    if name == "TR":
        return min(x - x0, y1 - 1 - y)
    if name == "BL":
        return min(x1 - 1 - x, y - y0)
    return min(x - x0, y - y0)


def complete_discs(a: np.ndarray) -> np.ndarray:
    out = a.astype(np.float64).copy()
    src = a.astype(np.float64)
    h, w = a.shape[:2]
    for name, (cx, cy) in CENTERS.items():
        ox, oy = OUTDIR[name]
        x0 = max(0, int(cx - R_DISC - 2))
        x1 = min(w, int(cx + R_DISC + 3))
        y0 = max(0, int(cy - R_DISC - 2))
        y1 = min(h, int(cy + R_DISC + 3))
        for y in range(y0, y1):
            for x in range(x0, x1):
                dx, dy = x - cx, y - cy
                r = math.hypot(dx, dy)
                if r > R_DISC or r < 1e-6:
                    continue
                # How far this pixel is past the old tile (or just inside).
                dcut = dist_to_tile_edge(name, x, y)
                if dcut > BLEND_CUT:
                    continue  # firmly inside the intact tile
                # Rotate into the outward intact quadrant.
                rx, ry = dx, dy
                found = False
                for _ in range(4):
                    if rx * ox >= 0 and ry * oy >= 0:
                        found = True
                        break
                    rx, ry = -ry, rx  # 90° CCW
                if not found:
                    continue
                # Source must itself sit in the intact tile.
                sx, sy = cx + rx, cy + ry
                if not in_tile(name, sx, sy):
                    continue
                s = sample(src, sx, sy)
                rim = min(1.0, max(0.0, (R_DISC - r) / FEATHER_RIM))
                # Outside the tile: full reconstruction. Just inside: fade in.
                if dcut >= 0:
                    cutw = 1.0 - dcut / BLEND_CUT
                else:
                    cutw = 1.0
                wgt = rim * cutw
                if wgt <= 1e-3 or s[3] < 4:
                    continue
                sa = s[3] / 255.0 * wgt
                d = out[y, x]
                da = d[3] / 255.0
                oa = sa + da * (1 - sa)
                if oa <= 1e-6:
                    continue
                rgb = (s[:3] * sa + d[:3] * da * (1 - sa)) / oa
                out[y, x, :3] = rgb
                out[y, x, 3] = oa * 255.0
    return out


def fill_hole(out: np.ndarray) -> np.ndarray:
    alpha = out[..., 3]
    h, w = alpha.shape
    hole = np.zeros((h, w), dtype=bool)
    q = deque([(h // 2, w // 2)])
    hole[h // 2, w // 2] = True
    # Walk through soft (but not solid) pixels so we reach every pocket
    # of the hole without leaking through the gold bars (alpha ~255).
    while q:
        y, x = q.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < h and 0 <= nx < w and not hole[ny, nx] and alpha[ny, nx] < 200:
                hole[ny, nx] = True
                q.append((ny, nx))
    if hole[0].any() or hole[-1].any() or hole[:, 0].any() or hole[:, -1].any():
        raise RuntimeError("interior flood leaked to the outer edge")
    # Tuck 2px under the inner cyan edge.
    for _ in range(2):
        p = np.pad(hole, 1)
        hole = (
            p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:] | p[1:-1, 1:-1]
        )
    # Never paint the outer margin.
    hole[:8, :] = False
    hole[-8:, :] = False
    hole[:, :8] = False
    hole[:, -8:] = False
    sa = out[..., 3:4] / 255.0
    rgb = out[..., :3] * sa + np.array(PANEL, dtype=np.float64) * (1.0 - sa)
    out = out.copy()
    out[hole, :3] = rgb[hole]
    out[hole, 3] = 255
    return out


def main() -> None:
    src_path = Path(sys.argv[1]) if len(sys.argv) > 1 else SRC_DEFAULT
    if not src_path.exists():
        raise SystemExit(
            "Pass the original 456x456 frame:\n"
            "  git show origin/main:public/art/ui_modal_frame.webp > /tmp/ui_modal_frame_orig.webp\n"
            "  python3 scripts/make-modal-frame.py /tmp/ui_modal_frame_orig.webp"
        )
    a = np.array(Image.open(src_path).convert("RGBA"))
    if a.shape[0] != 456:
        raise SystemExit(f"expected 456x456 original, got {a.shape}")
    out = complete_discs(a)
    out = fill_hole(out)
    img = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGBA")
    # Lossy-high keeps the file near the original 66KB.
    img.save(OUT, "WEBP", quality=95, method=6)
    prev = Path("/tmp/frame-work")
    prev.mkdir(parents=True, exist_ok=True)
    img.save(prev / "new.png")
    mag = Image.new("RGBA", img.size, (255, 0, 255, 255))
    Image.alpha_composite(mag, img).save(prev / "new-mag.png")
    dark = Image.new("RGBA", img.size, (8, 10, 12, 255))
    Image.alpha_composite(dark, img).save(prev / "new-dark.png")
    for name, box in (
        ("TL", (20, 10, 240, 230)),
        ("TR", (216, 10, 436, 230)),
        ("BL", (20, 226, 240, 446)),
        ("BR", (216, 226, 436, 446)),
    ):
        c = img.crop(box).resize(((box[2] - box[0]) * 3, (box[3] - box[1]) * 3), Image.Resampling.NEAREST)
        bg = Image.new("RGBA", c.size, (8, 10, 12, 255))
        Image.alpha_composite(bg, c).save(prev / f"corner-{name}.png")
        bgm = Image.new("RGBA", c.size, (255, 0, 255, 255))
        Image.alpha_composite(bgm, c).save(prev / f"corner-{name}-mag.png")
    print(f"wrote {OUT} size={img.size} bytes={OUT.stat().st_size} slice={SLICE}")


if __name__ == "__main__":
    main()
