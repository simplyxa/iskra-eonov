#!/usr/bin/env python3
"""Build a thin etherit-crystal modal frame and a compact corner jewel.

Usage:
  python3 scripts/make-modal-frame.py
"""
from __future__ import annotations

import math
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
ART = Path(__file__).resolve().parent / "modal-frame-src"
PREV = Path("/tmp/frame-work")
OUT_FRAME = ROOT / "public" / "art" / "ui_modal_frame.webp"
OUT_CORNER = ROOT / "public" / "art" / "ui_modal_corner.webp"

# Display-first geometry. At --frame-bw 20px and SLICE 160:
#   2px metal ≈ 16 src, 1.5px cyan ≈ 12 src, crystal fills the rest.
SIZE = 1280
SLICE = 160
OUTER = 4           # faint outer glow
METAL_OUT = 16      # outer gold-dark rim
CRYSTAL_H = 108     # faceted etherit inlay
METAL_IN = 12       # inner dark-metal rim
CYAN_W = 12         # cyan lip toward the panel
BAR = METAL_OUT + CRYSTAL_H + METAL_IN + CYAN_W  # 148
PANEL_TUCK = SLICE - OUTER - BAR  # 8
assert PANEL_TUCK >= 6, PANEL_TUCK

PANEL = np.array([0x12, 0x1C, 0x1F, 255], dtype=np.uint8)
PAD = 96  # transparent padding around the corner asset

METAL_DARK = np.array([22, 16, 10], dtype=np.float64)
METAL_MID = np.array([72, 54, 28], dtype=np.float64)
METAL_HI = np.array([186, 148, 82], dtype=np.float64)
CYAN = np.array([72, 216, 210], dtype=np.float64)
CYAN_SOFT = np.array([40, 150, 150], dtype=np.float64)


def as_rgba(arr: np.ndarray) -> np.ndarray:
    if arr.dtype != np.uint8:
        arr = np.clip(arr, 0, 255).astype(np.uint8)
    if arr.ndim == 2:
        arr = np.dstack([arr, arr, arr, np.full(arr.shape, 255, np.uint8)])
    if arr.shape[2] == 3:
        a = np.full(arr.shape[:2] + (1,), 255, np.uint8)
        arr = np.concatenate([arr, a], axis=2)
    return arr


def save_preview(arr, name, bg=(8, 10, 12, 255), zoom=1):
    PREV.mkdir(parents=True, exist_ok=True)
    im = Image.fromarray(as_rgba(arr), "RGBA")
    if zoom != 1:
        im = im.resize((im.width * zoom, im.height * zoom), Image.Resampling.NEAREST)
    canvas = Image.new("RGBA", im.size, bg)
    Image.alpha_composite(canvas, im).save(PREV / name)
    print("preview", PREV / name, im.size)


def write_webp(arr, path: Path):
    img = Image.fromarray(as_rgba(arr), "RGBA")
    img.save(path, "WEBP", quality=95, method=6)
    print(f"wrote {path} {img.size} {path.stat().st_size} bytes")


def make_seamless(tile: np.ndarray, overlap=140) -> np.ndarray:
    tile = tile[:, :, :3].astype(np.float64)
    h, w = tile.shape[:2]
    shifted = np.roll(np.roll(tile, w // 2, axis=1), h // 2, axis=0)
    yy, xx = np.ogrid[0:h, 0:w]
    edge = np.minimum(np.minimum(xx, w - 1 - xx), np.minimum(yy, h - 1 - yy))
    w_orig = np.clip(edge / float(overlap), 0, 1)
    w_orig = w_orig * w_orig * (3 - 2 * w_orig)
    out = tile * w_orig[..., None] + shifted * (1 - w_orig)[..., None]
    return np.clip(out, 0, 255).astype(np.uint8)


def metal_ramp(n: int, highlight_at=0.30) -> np.ndarray:
    t = np.linspace(0, 1, n)
    cols = np.zeros((n, 3), dtype=np.float64)
    for i, u in enumerate(t):
        if u < highlight_at:
            k = u / highlight_at
            cols[i] = METAL_DARK * (1 - k) + METAL_HI * k
        elif u < 0.55:
            k = (u - highlight_at) / (0.55 - highlight_at)
            cols[i] = METAL_HI * (1 - k) + METAL_MID * k
        else:
            k = (u - 0.55) / 0.45
            cols[i] = METAL_MID * (1 - k) + METAL_DARK * k
    return cols


def sample_crystal_band(tex: np.ndarray, width: int, height: int, x0: int = 40, y0: int = 90) -> np.ndarray:
    """Scale so one crystal nearly fills the channel height."""
    th, tw = tex.shape[:2]
    # Crystals in the source tile are ~130-160 px tall.
    crystal_src = 145
    scale = height / crystal_src  # dest px per src px
    src_w = max(1, int(round(width / scale)))
    src_h = max(1, int(round(height / scale)))
    xs = (np.arange(src_w) + x0) % tw
    ys = (np.arange(src_h) + y0) % th
    band = tex[ys[:, None], xs[None, :]]
    crystal = np.array(
        Image.fromarray(band).resize((width, height), Image.Resampling.LANCZOS)
    ).astype(np.float64)
    # Subtle cyan lift so it stays luminous at small sizes
    crystal[:, :, 1] = np.minimum(255, crystal[:, :, 1] * 1.03 + 3)
    crystal[:, :, 2] = np.minimum(255, crystal[:, :, 2] * 1.04 + 5)
    return crystal


def build_bar_strip(tex: np.ndarray, width: int, x0: int = 40) -> np.ndarray:
    """Horizontal bar, height=SLICE, width=width, RGBA. Panel at the bottom."""
    h = SLICE
    strip = np.zeros((h, width, 4), dtype=np.float64)
    y0 = OUTER
    y_m1 = y0 + METAL_OUT
    y_xt = y_m1 + CRYSTAL_H
    y_m2 = y_xt + METAL_IN
    y_cy = y_m2 + CYAN_W
    assert y_cy == OUTER + BAR, (y_cy, OUTER + BAR)

    crystal = sample_crystal_band(tex, width, CRYSTAL_H, x0=x0, y0=90)
    strip[y_m1:y_xt, :, :3] = crystal
    strip[y_m1:y_xt, :, 3] = 255
    # Inset shadow under the outer rim so crystals sit in a channel
    for i in range(5):
        k = (5 - i) / 5 * 0.28
        row = strip[y_m1 + i, :, :3]
        strip[y_m1 + i, :, :3] = row * (1 - k) + METAL_DARK * k

    r1 = metal_ramp(METAL_OUT, highlight_at=0.32)
    r2 = metal_ramp(METAL_IN, highlight_at=0.28)
    for i in range(METAL_OUT):
        strip[y0 + i, :, :3] = r1[i]
        strip[y0 + i, :, 3] = 255
    for i in range(METAL_IN):
        strip[y_xt + i, :, :3] = r2[i]
        strip[y_xt + i, :, 3] = 255
    # Hairline gold on the outer lip
    strip[y0, :, :3] = METAL_HI * 0.82 + METAL_DARK * 0.18
    strip[y0 + 1, :, :3] = METAL_HI * 0.45 + METAL_MID * 0.55

    for i in range(CYAN_W):
        u = i / max(1, CYAN_W - 1)
        if i == 0:
            col = CYAN
        elif i <= 2:
            col = CYAN * (1 - 0.18 * i) + CYAN_SOFT * (0.18 * i)
        else:
            col = CYAN_SOFT * (1 - u) + PANEL[:3] * u
        strip[y_m2 + i, :, :3] = col
        strip[y_m2 + i, :, 3] = 255

    strip[y_cy:h, :, :3] = PANEL[:3]
    strip[y_cy:h, :, 3] = 255

    for i in range(1, 4):
        y = y0 - i
        if y < 0:
            break
        strip[y, :, :3] = CYAN_SOFT * 0.35 + METAL_DARK * 0.65
        strip[y, :, 3] = 55 * (1 - i / 4)

    return np.clip(strip, 0, 255).astype(np.uint8)


def rot90(arr, k=1):
    return np.rot90(arr, k=k)


def build_frame(full_top: np.ndarray) -> np.ndarray:
    """9-slice frame: mid bars only, panel-filled interiors, empty outer corners."""
    assert full_top.shape[1] >= SIZE
    out = np.zeros((SIZE, SIZE, 4), dtype=np.uint8)
    mid0, mid1 = SLICE, SIZE - SLICE
    top = full_top[:, :SIZE]
    left = rot90(top, 1)
    bottom = rot90(top, 2)
    right = rot90(top, 3)

    out[0:SLICE, mid0:mid1] = top[:, mid0:mid1]
    out[SIZE - SLICE:SIZE, mid0:mid1] = bottom[:, mid0:mid1]
    out[mid0:mid1, 0:SLICE] = left[mid0:mid1, :]
    out[mid0:mid1, SIZE - SLICE:SIZE] = right[mid0:mid1, :]

    out[SLICE:SIZE - SLICE, SLICE:SIZE - SLICE] = PANEL
    inner = OUTER + BAR
    out[inner:SLICE, inner:SLICE] = PANEL
    out[inner:SLICE, SIZE - SLICE:SIZE - inner] = PANEL
    out[SIZE - SLICE:SIZE - inner, inner:SLICE] = PANEL
    out[SIZE - SLICE:SIZE - inner, SIZE - SLICE:SIZE - inner] = PANEL
    return out


def extract_cluster(path: Path) -> np.ndarray:
    """Crystal cluster + claw mount, no ring band, defringed off black."""
    im = Image.open(path).convert("RGBA")
    a = np.array(im)
    rgb = a[:, :, :3].astype(np.int16)
    mx = rgb.max(axis=2)
    mn = rgb.min(axis=2)
    is_bg = (mx < 24) & ((mx - mn) < 16)
    h, w = is_bg.shape
    vis = np.zeros((h, w), dtype=bool)
    q = deque()
    for x in range(w):
        if is_bg[0, x]:
            vis[0, x] = True
            q.append((0, x))
        if is_bg[h - 1, x]:
            vis[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if is_bg[y, 0]:
            vis[y, 0] = True
            q.append((y, 0))
        if is_bg[y, w - 1]:
            vis[y, w - 1] = True
            q.append((y, w - 1))
    while q:
        y, x = q.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < h and 0 <= nx < w and not vis[ny, nx] and is_bg[ny, nx]:
                vis[ny, nx] = True
                q.append((ny, nx))

    alpha = np.where(vis, 0, 255).astype(np.uint8)
    soft = Image.fromarray(alpha, "L").filter(ImageFilter.GaussianBlur(radius=1.2))
    alpha = np.array(soft)
    alpha[vis] = 0
    alpha[~vis & (mx > 28)] = 255

    ys, xs = np.where(alpha > 24)
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    height = y1 - y0
    width = x1 - x0
    # Keep cluster + full diamond, cut before the ring band.
    y_cut = y0 + int(height * 0.625)
    x_cut = x0 + int(width * 0.63)
    pad = 4
    xa, xb = max(0, x0 - pad), min(w, x_cut + pad)
    ya, yb = max(0, y0 - pad), min(h, y_cut + pad)
    crop = a[ya:yb, xa:xb].copy()
    crop[:, :, 3] = alpha[ya:yb, xa:xb]

    # Soft-erase leftover ring / claw debris on the lower right
    ch, cw = crop.shape[:2]
    yy, xx = np.ogrid[0:ch, 0:cw]
    fall = np.clip((xx - cw * 0.72) / (cw * 0.16), 0, 1) * np.clip((yy - ch * 0.48) / (ch * 0.14), 0, 1)
    crop[:, :, 3] = np.clip(crop[:, :, 3].astype(np.float64) * (1 - fall), 0, 255).astype(np.uint8)
    # Keep only the largest opaque component (drops ring crumbs)
    mask = crop[:, :, 3] > 20
    labels = np.zeros(mask.shape, dtype=np.int32)
    h_, w_ = mask.shape
    lab = 0
    sizes = {}
    for y in range(h_):
        for x in range(w_):
            if mask[y, x] and labels[y, x] == 0:
                lab += 1
                stack = [(y, x)]
                labels[y, x] = lab
                n = 0
                while stack:
                    cy, cx = stack.pop()
                    n += 1
                    for ny, nx in ((cy-1,cx),(cy+1,cx),(cy,cx-1),(cy,cx+1)):
                        if 0<=ny<h_ and 0<=nx<w_ and mask[ny,nx] and labels[ny,nx]==0:
                            labels[ny,nx] = lab
                            stack.append((ny,nx))
                sizes[lab] = n
    if sizes:
        keep = max(sizes, key=sizes.get)
        crop[:, :, 3] = np.where(labels == keep, crop[:, :, 3], 0)
    # Wipe the torn ribbon sitting just to the right of the diamond, not the diamond itself
    ch, cw = crop.shape[:2]
    yy, xx = np.ogrid[0:ch, 0:cw]
    crop[:, :, 3] = np.where((xx > cw * 0.815) & (yy > ch * 0.64), 0, crop[:, :, 3])
    # Recolor magenta edge contamination toward teal instead of cutting a hole
    r = crop[:, :, 0].astype(np.int16)
    g = crop[:, :, 1].astype(np.int16)
    b = crop[:, :, 2].astype(np.int16)
    violet = (b > g + 18) & (r > g + 4) & (b > 80) & (crop[:, :, 3] > 0)
    teal = np.array([48, 168, 170], dtype=np.float64)
    rgb = crop[:, :, :3].astype(np.float64)
    # strength: more where green is weak
    strength = np.clip((b - g - 10) / 50.0, 0, 1) * violet
    rgb = rgb * (1 - strength[..., None] * 0.85) + teal * (strength[..., None] * 0.85)
    crop[:, :, :3] = np.clip(rgb, 0, 255).astype(np.uint8)

    # Defringe: un-premultiply against black, then slightly tighten
    rgb = crop[:, :, :3].astype(np.float64)
    al = crop[:, :, 3:4].astype(np.float64) / 255.0
    straight = np.divide(rgb, np.maximum(al, 1e-4))
    straight = np.clip(straight, 0, 255)
    # Where alpha is very low, keep as is (won't be visible)
    crop[:, :, :3] = np.where(al > 0.04, straight, rgb).astype(np.uint8)
    # Remove magenta/purple edge contamination from the generated backdrop
    r, g, b = crop[:, :, 0].astype(np.int16), crop[:, :, 1].astype(np.int16), crop[:, :, 2].astype(np.int16)
    magenta = (b > g + 20) & (r > g + 10) & (crop[:, :, 3] > 0)
    # Fade those pixels out; they sit on the silhouette
    crop[:, :, 3] = np.where(magenta, (crop[:, :, 3].astype(np.int16) * 0).astype(np.uint8), crop[:, :, 3])
    # Tighten hairline black fringe
    a2 = Image.fromarray(crop[:, :, 3], "L")
    eroded = np.array(a2.filter(ImageFilter.MinFilter(3)))
    # only shrink a little at the very edge
    edge = (crop[:, :, 3] > 0) & (eroded == 0)
    crop[:, :, 3] = np.where(edge, (crop[:, :, 3].astype(np.float64) * 0.35).astype(np.uint8), crop[:, :, 3])
    return crop


def assert_padding(arr: np.ndarray, border: int = 3) -> None:
    a = arr[:, :, 3]
    ring = np.zeros(a.shape, dtype=bool)
    ring[:border, :] = True
    ring[-border:, :] = True
    ring[:, :border] = True
    ring[:, -border:] = True
    mx = int(a[ring].max()) if ring.any() else 0
    if mx > 2:
        ys, xs = np.where(ring & (a > 2))
        raise RuntimeError(f"corner ink touches bound: maxA={mx} at ({xs[0]},{ys[0]})")
    ys, xs = np.where(a > 8)
    print(
        f"corner {arr.shape[1]}x{arr.shape[0]} ink "
        f"({xs.min()},{ys.min()})-({xs.max()},{ys.max()}) "
        f"pad LTRB {int(xs.min())} {int(ys.min())} "
        f"{arr.shape[1]-1-int(xs.max())} {arr.shape[0]-1-int(ys.max())} "
        f"border{border}px maxA={mx}"
    )


def paste(dst, src, x, y):
    sh, sw = src.shape[:2]
    x1, y1 = x + sw, y + sh
    dx0, dy0 = max(0, x), max(0, y)
    dx1, dy1 = min(dst.shape[1], x1), min(dst.shape[0], y1)
    sx0, sy0 = dx0 - x, dy0 - y
    sx1, sy1 = sx0 + (dx1 - dx0), sy0 + (dy1 - dy0)
    if dx1 <= dx0 or dy1 <= dy0:
        return
    src_p = src[sy0:sy1, sx0:sx1].astype(np.float64)
    dst_p = dst[dy0:dy1, dx0:dx1].astype(np.float64)
    sa = src_p[:, :, 3:4] / 255.0
    da = dst_p[:, :, 3:4] / 255.0
    out_a = sa + da * (1 - sa)
    rgb = src_p[:, :, :3] * sa + dst_p[:, :, :3] * da * (1 - sa)
    rgb = np.divide(rgb, np.maximum(out_a, 1e-6))
    out = np.empty_like(dst_p)
    out[:, :, :3] = np.clip(rgb, 0, 255)
    out[:, :, 3] = np.clip(out_a[:, :, 0] * 255, 0, 255)
    dst[dy0:dy1, dx0:dx1] = out.astype(np.uint8)


def build_corner(full_top: np.ndarray, cluster: np.ndarray) -> np.ndarray:
    """TL corner: bar stubs matching the 9-slice + compact jewel, plus PAD."""
    top = full_top[:, :SIZE]
    left = rot90(top, 1)
    logical = np.zeros((SLICE, SLICE, 4), dtype=np.uint8)
    logical[:, :] = top[:, :SLICE]
    join = OUTER + BAR
    logical[join:SLICE, :] = left[join:SLICE, :SLICE]
    # Finish the outer-left metal so the L has a continuous bronze lip
    x0, x1 = OUTER, min(SLICE, OUTER + METAL_OUT)
    logical[OUTER:join, x0:x1] = left[OUTER:join, x0:x1]

    ch, cw = cluster.shape[:2]
    # Display target ~30px tall at 20px border: source height ≈ 240, ~1.45× bar.
    target_h = int(BAR * 1.48)
    scale = target_h / ch
    new_w, new_h = max(1, int(cw * scale)), max(1, int(ch * scale))
    jewel = Image.fromarray(as_rgba(cluster), "RGBA").resize((new_w, new_h), Image.Resampling.LANCZOS)
    # Point the main crystal toward the outer (top-left) corner
    jewel = jewel.rotate(20, resample=Image.Resampling.BICUBIC, expand=True)
    j = np.array(jewel)
    jh, jw = j.shape[:2]

    # Mount sits on the L junction; tips only slightly proud of the outer metal.
    jx = int(OUTER + BAR * 0.52 - jw * 0.55)
    jy = int(OUTER + BAR * 0.62 - jh * 0.76)

    canvas = np.zeros((SLICE + 2 * PAD, SLICE + 2 * PAD, 4), dtype=np.uint8)
    canvas[PAD:PAD + SLICE, PAD:PAD + SLICE] = logical
    paste(canvas, j, PAD + jx, PAD + jy)

    # Soft cyan-gold halo, kept inside the padding
    halo = Image.fromarray(canvas[:, :, 3], "L").filter(ImageFilter.GaussianBlur(radius=3.0))
    ha = np.array(halo).astype(np.float64) / 255.0
    ink = canvas[:, :, 3].astype(np.float64) / 255.0
    add = np.clip(ha * 0.40 - ink, 0, 1)
    glow_col = CYAN * 0.50 + np.array([30, 50, 40])
    for c in range(3):
        canvas[:, :, c] = np.clip(canvas[:, :, c] + glow_col[c] * add, 0, 255).astype(np.uint8)
    canvas[:, :, 3] = np.clip(canvas[:, :, 3] + add * 80, 0, 255).astype(np.uint8)
    # Keep a uniform square pad; if ink hits the border, raise PAD and rebuild.
    return canvas


def simulate_display(frame, corner, bw=20, card=320, name="sim-390.png"):
    """Composite a CSS-like 9-slice + overlay at phone size, 3x for inspection."""
    dpr = 3
    W = (card + 2 * bw) * dpr
    H = int((220 + 2 * bw) * dpr)
    bw_px = bw * dpr
    # Stretch mid bars
    mid_src = SIZE - 2 * SLICE
    mid_dst_w = W - 2 * bw_px
    mid_dst_h = H - 2 * bw_px
    canvas = Image.new("RGBA", (W, H), (18, 22, 24, 255))
    # panel
    panel = Image.new("RGBA", (mid_dst_w, mid_dst_h), (0x12, 0x1C, 0x1F, 255))
    canvas.paste(panel, (bw_px, bw_px))
    fr = Image.fromarray(as_rgba(frame), "RGBA")
    # top mid
    top = fr.crop((SLICE, 0, SIZE - SLICE, SLICE)).resize((mid_dst_w, bw_px), Image.Resampling.LANCZOS)
    bot = fr.crop((SLICE, SIZE - SLICE, SIZE - SLICE, SIZE)).resize((mid_dst_w, bw_px), Image.Resampling.LANCZOS)
    left = fr.crop((0, SLICE, SLICE, SIZE - SLICE)).resize((bw_px, mid_dst_h), Image.Resampling.LANCZOS)
    right = fr.crop((SIZE - SLICE, SLICE, SIZE, SIZE - SLICE)).resize((bw_px, mid_dst_h), Image.Resampling.LANCZOS)
    canvas.paste(top, (bw_px, 0))
    canvas.paste(bot, (bw_px, H - bw_px))
    canvas.paste(left, (0, bw_px))
    canvas.paste(right, (W - bw_px, bw_px))
    # corners from 9-slice (should be empty/panel)
    tl = fr.crop((0, 0, SLICE, SLICE)).resize((bw_px, bw_px), Image.Resampling.LANCZOS)
    tr = fr.crop((SIZE - SLICE, 0, SIZE, SLICE)).resize((bw_px, bw_px), Image.Resampling.LANCZOS)
    bl = fr.crop((0, SIZE - SLICE, SLICE, SIZE)).resize((bw_px, bw_px), Image.Resampling.LANCZOS)
    br = fr.crop((SIZE - SLICE, SIZE - SLICE, SIZE, SIZE)).resize((bw_px, bw_px), Image.Resampling.LANCZOS)
    canvas.paste(tl, (0, 0))
    canvas.paste(tr, (W - bw_px, 0))
    canvas.paste(bl, (0, H - bw_px))
    canvas.paste(br, (W - bw_px, H - bw_px))
    # overlay corners
    src = Image.fromarray(as_rgba(corner), "RGBA")
    scale = (bw * dpr) / SLICE
    disp_w = int(round(corner.shape[1] * scale))
    disp_h = int(round(corner.shape[0] * scale))
    pad_d = int(round(PAD * scale))
    jewel = src.resize((disp_w, disp_h), Image.Resampling.LANCZOS)
    def put(im, x, y, fx=1, fy=1):
        piece = im
        if fx < 0 and fy < 0:
            piece = im.transpose(Image.Transpose.ROTATE_180)
        elif fx < 0:
            piece = im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        elif fy < 0:
            piece = im.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        canvas.alpha_composite(piece, (x, y))
    put(jewel, -pad_d, -pad_d, 1, 1)
    put(jewel, W - disp_w + pad_d, -pad_d, -1, 1)
    put(jewel, -pad_d, H - disp_h + pad_d, 1, -1)
    put(jewel, W - disp_w + pad_d, H - disp_h + pad_d, -1, -1)
    canvas.save(PREV / name)
    print("sim", PREV / name, canvas.size, f"bar~{BAR/SLICE*bw:.1f}px")


def main():
    PREV.mkdir(parents=True, exist_ok=True)
    tile = np.array(Image.open(ART / "etherit-crystal-tile.jpg").convert("RGB"))
    seamless = make_seamless(tile, overlap=140)
    full = build_bar_strip(seamless, width=SIZE, x0=60)
    save_preview(full, "bar-strip.png", zoom=2)
    # display-scale crop of the bar (20px tall * 8 = 160 for inspection)
    bar_only = full[0:SLICE, 0:400]
    disp = Image.fromarray(as_rgba(bar_only)).resize(
        (int(400 * 20 / SLICE) * 8, 20 * 8), Image.Resampling.LANCZOS
    )
    Image.new("RGBA", disp.size, (8, 10, 12, 255)).alpha_composite(disp, (0, 0))
    Image.alpha_composite(Image.new("RGBA", disp.size, (8, 10, 12, 255)), disp).save(PREV / "bar-at-display-8x.png")

    frame = build_frame(full)
    save_preview(frame, "frame-v3-magenta.png", bg=(255, 0, 255, 255))
    save_preview(frame, "frame-v3-dark.png")
    write_webp(frame, OUT_FRAME)

    cluster = extract_cluster(ART / "etherit-corner-raw.jpg")
    save_preview(cluster, "cluster-mag.png", bg=(255, 0, 255, 255), zoom=2)
    corner = build_corner(full, cluster)
    save_preview(corner, "corner-v3-mag.png", bg=(255, 0, 255, 255), zoom=2)
    save_preview(corner, "corner-v3-dark.png", zoom=2)
    assert_padding(corner, border=3)
    write_webp(corner, OUT_CORNER)
    simulate_display(frame, corner, bw=20, card=360-40, name="sim-390-3x.png")
    simulate_display(frame, corner, bw=18, card=327-36, name="sim-375-3x.png")
    print(
        f"CSS --frame-slice={SLICE} --corner-src={corner.shape[0]} "
        f"--corner-pad={PAD} --frame-bw=20 (visible bar {BAR/SLICE*20:.1f}px) "
        f"--frame-bw=18 -> {BAR/SLICE*18:.1f}px"
    )


if __name__ == "__main__":
    main()
