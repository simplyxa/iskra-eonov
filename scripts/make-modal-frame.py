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
#   tips poke ~2px out, body ~10px with relief, inner ~6–7px fades to the panel.
SIZE = 1280
SLICE = 160
OUTER = 20          # room for protruding tips + drop shadow, not clipped
BEZEL = 7           # thin dark-metal valley between tips
CRYSTAL_H = 78      # raised crystal body
FADE_H = 55         # soft sink into the panel; no hard inner line
BAR = BEZEL + CRYSTAL_H + FADE_H  # 140
assert OUTER + BAR == SLICE, (OUTER, BAR, SLICE)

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
    crystal_src = 145
    scale = height / crystal_src
    src_w = max(1, int(round(width / scale)))
    src_h = max(1, int(round(height / scale)))
    xs = (np.arange(src_w) + x0) % tw
    ys = (np.arange(src_h) + y0) % th
    band = tex[ys[:, None], xs[None, :]]
    crystal = np.array(
        Image.fromarray(band).resize((width, height), Image.Resampling.LANCZOS)
    ).astype(np.float64)
    crystal[:, :, 1] = np.minimum(255, crystal[:, :, 1] * 1.03 + 3)
    crystal[:, :, 2] = np.minimum(255, crystal[:, :, 2] * 1.04 + 5)
    return crystal


def _blur(ch: np.ndarray, radius: float) -> np.ndarray:
    arr = np.asarray(ch, dtype=np.float64)
    one_d = arr.ndim == 1
    if one_d:
        arr = arr[None, :]
    im = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "L")
    out = np.array(im.filter(ImageFilter.GaussianBlur(radius=radius))).astype(np.float64)
    return out.reshape(-1) if one_d else out


def shade_crystals(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Facet lighting: lit top/left, shadowed bottom/right, sharp speculars.

    Returns (shaded RGB, height map 0..1).
    """
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    lum = (0.25 * r + 0.50 * g + 0.25 * b) / 255.0
    height = _blur(lum * 255.0, 0.7) / 255.0
    # Keep facet edges crisp
    height = np.clip(height * 0.55 + lum * 0.45, 0, 1)
    dy, dx = np.gradient(height)
    # Exaggerate normals so relief reads at ~20px display size
    k = 5.2
    nx = -dx * k
    ny = -dy * k  # negative y is toward the outer edge (top of the strip)
    nz = np.ones_like(height)
    inv = 1.0 / np.maximum(np.sqrt(nx * nx + ny * ny + nz * nz), 1e-6)
    nx, ny, nz = nx * inv, ny * inv, nz * inv
    # Light from outside (top) and slightly from the left, coming forward
    Lx, Ly, Lz = -0.42, -0.78, 0.46
    invl = 1.0 / math.sqrt(Lx * Lx + Ly * Ly + Lz * Lz)
    Lx, Ly, Lz = Lx * invl, Ly * invl, Lz * invl
    ndotl = np.clip(nx * Lx + ny * Ly + nz * Lz, 0, 1)
    # Wrap a little so shadowed facets stay readable, not black
    diffuse = 0.38 + 0.85 * ndotl
    # Specular glints (view is straight on)
    hx, hy, hz = Lx, Ly, Lz + 1.0
    invh = 1.0 / math.sqrt(hx * hx + hy * hy + hz * hz)
    spec = np.clip(nx * hx * invh + ny * hy * invh + nz * hz * invh, 0, 1)
    spec = spec ** 28
    # Tiny extra sparkles on local peaks
    spark = np.clip((height - 0.72) / 0.28, 0, 1) ** 2 * (ndotl ** 3)
    highlight = spec * 0.85 + spark * 0.55
    lit = rgb * diffuse[..., None]
    hi = np.array([210, 245, 250], dtype=np.float64)
    lit = lit + highlight[..., None] * hi
    # Deepen downward/inward facets
    shadow = np.clip(0.25 - ndotl, 0, 1)
    lit = lit * (1.0 - 0.35 * shadow)[..., None]
    return np.clip(lit, 0, 255), height


def build_bar_strip(tex: np.ndarray, width: int, x0: int = 40) -> np.ndarray:
    """Horizontal bar with protruding crystal relief and an inner fade to the panel."""
    h = SLICE
    y_bezel = OUTER
    y_body = y_bezel + BEZEL
    y_fade = y_body + CRYSTAL_H
    assert y_fade + FADE_H == h

    # Sample one continuous band: tips + body + fade, so the sink is real texture
    tall = OUTER + 4 + CRYSTAL_H + FADE_H
    raw = sample_crystal_band(tex, width, tall, x0=x0, y0=70)
    shaded_tall, h_tall = shade_crystals(raw)
    # Row 0 of raw sits a little above the bezel so tips have texture
    # Map: src row (4) ~= y = 0?  Place so src_row = y + 4, bezel at y=OUTER uses src OUTER+4
    def src_row(y):
        return int(np.clip(y + 4, 0, tall - 1))

    body = shaded_tall[src_row(y_body):src_row(y_body) + CRYSTAL_H]
    h_body = h_tall[src_row(y_body):src_row(y_body) + CRYSTAL_H]

    # Peak profile: how far each column's crystal pokes past the bezel
    peak = h_tall[: max(8, OUTER // 2) + CRYSTAL_H // 4].max(axis=0)
    peak = _blur(np.asarray(peak).reshape(-1) * 255.0, 2.2) / 255.0
    lo, hi = np.percentile(peak, 12), np.percentile(peak, 96)
    peak_n = np.clip((peak - lo) / max(hi - lo, 1e-6), 0, 1)
    peak_n = np.asarray(peak_n).reshape(-1) ** 1.35
    max_ext = OUTER - 5
    min_ext = 3
    ext = min_ext + peak_n * (max_ext - min_ext)

    strip = np.zeros((h, width, 4), dtype=np.float64)

    # --- drop shadow (offset inward, under the protruding body) ---
    yy = np.arange(h)[:, None]
    sil_h = np.where(yy <= (y_bezel - ext)[None, :], 0.0, 1.0)
    sil_h[y_fade:, :] = 0
    sil_img = Image.fromarray((np.clip(sil_h, 0, 1) * 255).astype(np.uint8), "L")
    shadow = np.array(sil_img.filter(ImageFilter.GaussianBlur(radius=3.2))).astype(np.float64) / 255.0
    shadow = np.pad(shadow, ((4, 0), (1, 0)), mode="constant")[:h, :width]
    sh_col = np.array([6, 8, 10], dtype=np.float64)
    strip[:, :, :3] = sh_col
    strip[:, :, 3] = shadow * 140

    # --- thin metal bezel in the valleys, under the crystals ---
    r_bezel = metal_ramp(BEZEL + 2, highlight_at=0.34)
    for i in range(BEZEL + 2):
        y = y_bezel - 1 + i
        if y_bezel <= y < y_body + 1:
            a = 1.0
            col = r_bezel[min(i, len(r_bezel) - 1)]
            existing_a = strip[y, :, 3] / 255.0
            na = a + existing_a * (1 - a)
            rgb = col * a + strip[y, :, :3] * existing_a[:, None] * (1 - a)
            strip[y, :, :3] = np.divide(rgb, np.maximum(na[:, None], 1e-6))
            strip[y, :, 3] = na * 255
    lip = y_bezel
    if 0 <= lip < h:
        strip[lip, :, :3] = METAL_HI * 0.70 + METAL_DARK * 0.30
        strip[lip, :, 3] = np.maximum(strip[lip, :, 3], 220)

    # --- crystal body (continuous into the fade region) ---
    for y in range(y_body, h):
        row = shaded_tall[src_row(y)]
        strip[y, :, :3] = row
        strip[y, :, 3] = 255
    # Contact shadow just inside the bezel
    for i in range(6):
        y = y_body + i
        k = (6 - i) / 6 * 0.32
        strip[y, :, :3] = strip[y, :, :3] * (1 - k) + METAL_DARK * k

    # --- protruding tips ---
    for y in range(0, y_body):
        dist = y_bezel - y
        inside = ext - dist
        alpha = np.clip(inside / 2.2, 0, 1)
        alpha = alpha * alpha * (3 - 2 * alpha)
        if float(alpha.max()) < 0.02:
            continue
        row = shaded_tall[src_row(y)]
        da = strip[y, :, 3] / 255.0
        na = alpha + da * (1 - alpha)
        rgb = row * alpha[:, None] + strip[y, :, :3] * da[:, None] * (1 - alpha[:, None])
        strip[y, :, :3] = np.divide(rgb, np.maximum(na[:, None], 1e-6))
        strip[y, :, 3] = na * 255

    # Soft outer glow along the tip silhouette
    tip_a = strip[:y_body, :, 3]
    glow = np.array(
        Image.fromarray(tip_a.astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(radius=1.6))
    ).astype(np.float64) / 255.0
    add = np.clip(glow * 0.55 - tip_a / 255.0, 0, 1)
    glow_col = np.array([30, 80, 90], dtype=np.float64)
    for c in range(3):
        strip[:y_body, :, c] = np.clip(strip[:y_body, :, c] + glow_col[c] * add, 0, 255)
    strip[:y_body, :, 3] = np.clip(strip[:y_body, :, 3] + add * 70, 0, 255)

    # --- inner sink: continuous crystal texture fades into the panel, no hard line ---
    recede = _blur(h_body.mean(axis=0) * 255.0, 3.0) / 255.0
    recede = np.asarray(recede).reshape(-1)
    overlap = 8
    fade_start = y_fade - overlap
    # Pre-blur lower rows progressively so facets soften as they recede
    fade_block = strip[fade_start:, :, :3].copy()
    for y in range(fade_start, h):
        t = (y - fade_start) / float(h - 1 - fade_start)
        local = np.clip(t - 0.06 * recede, 0, 1)
        u = local * local * (3 - 2 * local)
        # Soften: blend in a blurred copy more as we sink
        if t > 0.15:
            radius = 0.4 + 2.8 * t
            blur_row = _blur(fade_block[y - fade_start], radius)  # this is 1d? no, row is (W,3)
            # blur each channel of the remaining block at this strength? do per-row box later
            src = fade_block[y - fade_start]
        else:
            src = fade_block[y - fade_start]
        panel = PANEL[:3].astype(np.float64)
        # Slightly darken the crystal as it sinks, then mix to panel
        src = src * (1.0 - 0.25 * u)[:, None]
        col = src * (1 - u)[:, None] + panel * u[:, None]
        strip[y, :, :3] = col
        strip[y, :, 3] = 255

    # Progressive blur of the fade as a whole (avoids per-row streaks)
    fade = strip[fade_start:, :, :3].copy()
    for ch in range(3):
        faded = fade[:, :, ch]
        # blur more toward the panel: lerp original to blurred
        blur1 = np.array(Image.fromarray(np.clip(faded, 0, 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(radius=1.2))).astype(np.float64)
        blur2 = np.array(Image.fromarray(np.clip(faded, 0, 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(radius=2.6))).astype(np.float64)
        rows = fade.shape[0]
        wt = np.linspace(0, 1, rows)[:, None] ** 1.2
        mix = faded * (1 - wt) + blur1 * wt * (1 - wt) + blur2 * (wt * wt)
        fade[:, :, ch] = mix
    # Re-apply the panel gradient on the softened field so the end is clean
    rows = fade.shape[0]
    wt = np.linspace(0, 1, rows)[:, None]
    wt = wt * wt * (3 - 2 * wt)
    panel = PANEL[:3].astype(np.float64)
    fade = fade * (1 - wt)[..., None] + panel * wt[..., None]
    strip[fade_start:, :, :3] = fade
    strip[-4:, :, :3] = PANEL[:3]
    strip[fade_start:, :, 3] = 255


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
    # Inner edge of each 9-slice corner is already the panel (end of the fade).
    # Fill a small inner square so a slightly short overlay cannot leave a hole.
    inner = SLICE - 8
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
    logical[:OUTER, :OUTER, 3] = 0
    # Composite the left bar's outer relief (left-pointing tips + bezel) and
    # the downward arm, without covering the horizontal crystal body.
    left_tile = left[:SLICE, :SLICE]
    yy = np.arange(SLICE)[:, None]
    xx = np.arange(SLICE)[None, :]
    downward = yy >= (OUTER + BEZEL + CRYSTAL_H)  # fade / inner downward
    outer_left = xx < (OUTER + BEZEL + 6)
    use_left = downward | outer_left
    la = (left_tile[:, :, 3].astype(np.float64) / 255.0) * use_left
    da = logical[:, :, 3].astype(np.float64) / 255.0
    na = la + da * (1 - la)
    rgb = left_tile[:, :, :3].astype(np.float64) * la[..., None] + logical[:, :, :3].astype(np.float64) * da[..., None] * (1 - la[..., None])
    logical[:, :, :3] = np.divide(rgb, np.maximum(na[..., None], 1e-6)).astype(np.uint8)
    logical[:, :, 3] = np.clip(na * 255, 0, 255).astype(np.uint8)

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
    # Drop shadow under the jewel, toward the inner panel (down-right)
    sh = Image.fromarray(j[:, :, 3], "L").filter(ImageFilter.GaussianBlur(radius=4.0))
    sh_a = np.array(sh).astype(np.float64) / 255.0
    sh_img = np.zeros((j.shape[0], j.shape[1], 4), dtype=np.uint8)
    sh_img[:, :, :3] = (8, 10, 12)
    sh_img[:, :, 3] = np.clip(sh_a * 160, 0, 255).astype(np.uint8)
    paste(canvas, sh_img, PAD + jx + 7, PAD + jy + 9)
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
    save_preview(frame, "frame-v4-magenta.png", bg=(255, 0, 255, 255))
    save_preview(frame, "frame-v4-dark.png")
    write_webp(frame, OUT_FRAME)

    cluster = extract_cluster(ART / "etherit-corner-raw.jpg")
    save_preview(cluster, "cluster-mag.png", bg=(255, 0, 255, 255), zoom=2)
    corner = build_corner(full, cluster)
    save_preview(corner, "corner-v4-mag.png", bg=(255, 0, 255, 255), zoom=2)
    save_preview(corner, "corner-v4-dark.png", zoom=2)
    assert_padding(corner, border=3)
    write_webp(corner, OUT_CORNER)
    simulate_display(frame, corner, bw=20, card=360-40, name="sim-390-3x.png")
    simulate_display(frame, corner, bw=18, card=327-36, name="sim-375-3x.png")
    print(
        f"CSS --frame-slice={SLICE} --corner-src={corner.shape[0]} "
        f"--corner-pad={PAD} --frame-bw=20 (slice {20}px, fade {FADE_H/SLICE*20:.1f}px) "
        f"--frame-bw=18 -> slice 18px"
    )


if __name__ == "__main__":
    main()
