#!/usr/bin/env python3
"""Build the ceremonial modal frame and a complete corner medallion.

Usage:
  git show origin/main:public/art/ui_modal_frame.webp > /tmp/ui_modal_frame_orig.webp
  python3 scripts/make-modal-frame.py /tmp/ui_modal_frame_orig.webp

Writes:
  public/art/ui_modal_frame.webp     — bars + inner panel fill; corner tiles
                                      are plain (no cut ornament)
  public/art/ui_modal_corner.webp    — one complete TL medallion, generous
                                      transparent padding, ring centered

The other three corners are drawn in CSS by mirroring this asset.
"""
from __future__ import annotations

import math
import sys
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
OUT_FRAME = ROOT / "public" / "art" / "ui_modal_frame.webp"
OUT_CORNER = ROOT / "public" / "art" / "ui_modal_corner.webp"
PREV = Path("/tmp/frame-work")
PANEL = np.array([0x12, 0x1C, 0x1F, 255], dtype=np.float64)

# Fitted on the original 456x456 art.
CENTERS = {
    "TL": (141.0, 127.0),
    "TR": (314.0, 127.0),
    "BL": (141.0, 328.0),
    "BR": (314.0, 328.0),
}
OUTDIR = {"TL": (-1, -1), "TR": (1, -1), "BL": (-1, 1), "BR": (1, 1)}
TILE = {
    "TL": (0, 0, 192, 192),
    "TR": (264, 0, 456, 192),
    "BL": (0, 264, 192, 456),
    "BR": (264, 264, 456, 456),
}
ORIG = 456
OLD_SLICE = 192
# CSS slice for the bar 9-slice (corners of this slice stay plain).
SLICE = 168  # bar inner edge + a little panel; corners stay plain
# Complete the inner ring out to this radius (short inner tips, not long spikes).
R_DISC = 72.0
FEATHER_RIM = 5.0
BLEND_CUT = 4.0
# Medallion keep / fade radii for the standalone corner asset.
R_KEEP = 118.0  # outward spikes ~112 + glow
R_FADE = 128.0
# Do not reach the adjacent corner ornaments (gap around x/y 227).
R_CLIP = 226.0
# Transparent padding around the faded medallion, in source pixels.
PAD = 40
# Bar bands in the 456 source (outer..inner), used to leave bars in the frame.
BAR_OUTER = 48
BAR_INNER = 160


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
    x0, y0, x1, y1 = TILE[name]
    if name == "TL":
        return min(x1 - 1 - x, y1 - 1 - y)
    if name == "TR":
        return min(x - x0, y1 - 1 - y)
    if name == "BL":
        return min(x1 - 1 - x, y - y0)
    return min(x - x0, y - y0)


def complete_discs(a: np.ndarray) -> np.ndarray:
    """Rebuild the inner quarter of each ring from the intact outward quadrant."""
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
                dcut = dist_to_tile_edge(name, x, y)
                if dcut > BLEND_CUT:
                    continue
                rx, ry = dx, dy
                found = False
                for _ in range(4):
                    if rx * ox >= 0 and ry * oy >= 0:
                        found = True
                        break
                    rx, ry = -ry, rx
                if not found:
                    continue
                sx, sy = cx + rx, cy + ry
                if not in_tile(name, sx, sy):
                    continue
                s = sample(src, sx, sy)
                rim = min(1.0, max(0.0, (R_DISC - r) / FEATHER_RIM))
                cutw = 1.0 if dcut < 0 else 1.0 - dcut / BLEND_CUT
                wgt = rim * cutw
                if wgt <= 1e-3 or s[3] < 4:
                    continue
                sa = s[3] / 255.0 * wgt
                d = out[y, x]
                da = d[3] / 255.0
                oa = sa + da * (1 - sa)
                if oa <= 1e-6:
                    continue
                out[y, x, :3] = (s[:3] * sa + d[:3] * da * (1 - sa)) / oa
                out[y, x, 3] = oa * 255.0
    return out


def fill_hole(out: np.ndarray) -> np.ndarray:
    alpha = out[..., 3]
    h, w = alpha.shape
    hole = np.zeros((h, w), dtype=bool)
    q = deque([(h // 2, w // 2)])
    hole[h // 2, w // 2] = True
    while q:
        y, x = q.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < h and 0 <= nx < w and not hole[ny, nx] and alpha[ny, nx] < 200:
                hole[ny, nx] = True
                q.append((ny, nx))
    if hole[0].any() or hole[-1].any() or hole[:, 0].any() or hole[:, -1].any():
        raise RuntimeError("interior flood leaked to the outer edge")
    for _ in range(2):
        p = np.pad(hole, 1)
        hole = p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:] | p[1:-1, 1:-1]
    hole[:8, :] = False
    hole[-8:, :] = False
    hole[:, :8] = False
    hole[:, -8:] = False
    sa = out[..., 3:4] / 255.0
    rgb = out[..., :3] * sa + PANEL[:3] * (1.0 - sa)
    out = out.copy()
    out[hole, :3] = rgb[hole]
    out[hole, 3] = 255
    return out


def extract_corner(completed: np.ndarray) -> np.ndarray:
    """Square asset, ring-centered, soft circular mask, generous padding.

    Clipped so the adjacent corner ornaments and long bar arms are not
    included; a short bar stub stays so it can sit on top of the 9-slice bars.
    """
    cx, cy = CENTERS["TL"]
    rad = int(math.ceil(R_FADE)) + 2
    h, w = completed.shape[:2]
    x0, y0 = int(round(cx)) - rad, int(round(cy)) - rad
    side = 2 * rad
    canvas = np.zeros((side, side, 4), dtype=np.float64)
    sx0, sy0 = max(0, x0), max(0, y0)
    sx1, sy1 = min(w, x0 + side), min(h, y0 + side)
    dx0, dy0 = sx0 - x0, sy0 - y0
    canvas[dy0:dy0 + (sy1 - sy0), dx0:dx0 + (sx1 - sx0)] = completed[sy0:sy1, sx0:sx1]

    yy, xx = np.ogrid[0:side, 0:side]
    r = np.sqrt((xx - rad) ** 2 + (yy - rad) ** 2)
    wgt = np.ones((side, side), dtype=np.float64)
    fade = (r > R_KEEP) & (r <= R_FADE)
    wgt[fade] = np.clip(1.0 - (r[fade] - R_KEEP) / (R_FADE - R_KEEP), 0, 1)
    wgt[r > R_FADE] = 0
    # Cut before the neighbouring ornaments (mid-gap around 227).
    xs = np.arange(side) + x0
    ys = np.arange(side) + y0
    wgt[:, xs >= R_CLIP] = 0
    wgt[ys >= R_CLIP, :] = 0
    canvas[..., 3] *= wgt

    out_side = side + 2 * PAD
    out = np.zeros((out_side, out_side, 4), dtype=np.float64)
    out[PAD:PAD + side, PAD:PAD + side] = canvas
    return np.clip(out, 0, 255).astype(np.uint8)


def assert_padding(arr: np.ndarray, border: int = 3) -> None:
    """Fail if any ornament ink reaches the asset edge."""
    a = arr[..., 3]
    ring = np.zeros(a.shape, dtype=bool)
    ring[:border, :] = True
    ring[-border:, :] = True
    ring[:, :border] = True
    ring[:, -border:] = True
    mx = int(a[ring].max())
    if mx > 2:
        # Locate the offender for a useful error.
        ys, xs = np.where(ring & (a > 2))
        raise RuntimeError(
            f"corner ornament touches the asset bound: max alpha on {border}px "
            f"border is {mx} at ({xs[0]}, {ys[0]})"
        )
    # Also report the tight bbox and remaining pad.
    ys, xs = np.where(a > 8)
    if len(xs) == 0:
        raise RuntimeError("corner asset is empty")
    pad_l, pad_t = int(xs.min()), int(ys.min())
    pad_r, pad_b = arr.shape[1] - 1 - int(xs.max()), arr.shape[0] - 1 - int(ys.max())
    print(
        f"corner {arr.shape[1]}x{arr.shape[0]} ink bbox "
        f"({xs.min()},{ys.min()})-({xs.max()},{ys.max()}) "
        f"pad LTRB {pad_l} {pad_t} {pad_r} {pad_b} border{border}px maxA={mx}"
    )


def clean_frame_corners(filled: np.ndarray) -> np.ndarray:
    """Build a bar-only 9-slice: plain/transparent corners, bars on the edges,
    panel fill in the interior (no medallions)."""
    filled = as_rgba(filled).astype(np.float64)
    out = np.zeros_like(filled)

    # Center of the 9-slice: solid panel.
    out[SLICE:ORIG - SLICE, SLICE:ORIG - SLICE] = PANEL

    # Inner corner of each corner tile: a little panel so the border meets the
    # content box with no transparent gap. The rest of the corner stays empty
    # so the overlay medallion can sit on top.
    out[BAR_INNER:SLICE, BAR_INNER:SLICE] = PANEL  # TL
    out[BAR_INNER:SLICE, ORIG - SLICE:ORIG - BAR_INNER] = PANEL  # TR
    out[ORIG - SLICE:ORIG - BAR_INNER, BAR_INNER:SLICE] = PANEL  # BL
    out[ORIG - SLICE:ORIG - BAR_INNER, ORIG - SLICE:ORIG - BAR_INNER] = PANEL  # BR

    # Clean mid-bar samples (away from both ornaments).
    mid0, mid1 = 220, 248

    def tile_row(dst, y0, y1, x0, x1, src):
        sw = src.shape[1]
        width = x1 - x0
        reps = int(np.ceil(width / sw))
        strip = np.concatenate([src] * reps, axis=1)[:, :width]
        dst[y0:y1, x0:x1] = strip

    def tile_col(dst, y0, y1, x0, x1, src):
        sh = src.shape[0]
        height = y1 - y0
        reps = int(np.ceil(height / sh))
        strip = np.concatenate([src] * reps, axis=0)[:height, :]
        dst[y0:y1, x0:x1] = strip

    top_src = filled[0:SLICE, mid0:mid1]
    bot_src = filled[ORIG - SLICE:ORIG, mid0:mid1]
    left_src = filled[mid0:mid1, 0:SLICE]
    right_src = filled[mid0:mid1, ORIG - SLICE:ORIG]
    tile_row(out, 0, SLICE, SLICE, ORIG - SLICE, top_src)
    tile_row(out, ORIG - SLICE, ORIG, SLICE, ORIG - SLICE, bot_src)
    tile_col(out, SLICE, ORIG - SLICE, 0, SLICE, left_src)
    tile_col(out, SLICE, ORIG - SLICE, ORIG - SLICE, ORIG, right_src)
    return out



def as_rgba(arr: np.ndarray) -> np.ndarray:
    if arr.dtype != np.uint8:
        arr = np.clip(arr, 0, 255).astype(np.uint8)
    return arr


def save_preview(arr: np.ndarray, name: str, bg=(8, 10, 12, 255), zoom=1) -> None:
    PREV.mkdir(parents=True, exist_ok=True)
    im = Image.fromarray(as_rgba(arr), "RGBA")
    if zoom != 1:
        im = im.resize((im.width * zoom, im.height * zoom), Image.Resampling.NEAREST)
    canvas = Image.new("RGBA", im.size, bg)
    Image.alpha_composite(canvas, im).save(PREV / name)
    print("preview", PREV / name, im.size)


def write_webp(arr: np.ndarray, path: Path) -> None:
    img = Image.fromarray(as_rgba(arr), "RGBA")
    img.save(path, "WEBP", quality=95, method=6)
    print(f"wrote {path} {img.size} {path.stat().st_size} bytes")


def main() -> None:
    PREV.mkdir(parents=True, exist_ok=True)
    src_path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("/tmp/ui_modal_frame_orig.webp")
    if not src_path.exists():
        raise SystemExit(
            "Pass the original 456x456 frame:\n"
            "  git show origin/main:public/art/ui_modal_frame.webp > /tmp/ui_modal_frame_orig.webp\n"
            "  python3 scripts/make-modal-frame.py /tmp/ui_modal_frame_orig.webp"
        )
    a = np.array(Image.open(src_path).convert("RGBA"))
    if a.shape[0] != ORIG:
        raise SystemExit(f"expected 456x456 original, got {a.shape}")

    completed = complete_discs(a)
    filled = fill_hole(completed)
    save_preview(filled, "src-completed.png")

    corner = extract_corner(filled)
    assert_padding(corner, border=3)
    save_preview(corner, "corner-asset-dark.png", zoom=2)
    save_preview(corner, "corner-asset-magenta.png", bg=(255, 0, 255, 255), zoom=2)
    write_webp(corner, OUT_CORNER)

    frame = clean_frame_corners(filled)
    save_preview(frame, "frame-bars-magenta.png", bg=(255, 0, 255, 255))
    save_preview(frame, "frame-bars-dark.png")
    write_webp(frame, OUT_FRAME)
    print(f"CSS slice={SLICE} ring-center TL={CENTERS['TL']} corner-src={corner.shape[0]}")


if __name__ == "__main__":
    main()
