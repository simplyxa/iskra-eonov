#!/usr/bin/env python3
"""ui_etherit_plus.webp — ornate gold plus with a metal bevel, 3x, transparent."""
from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageChops

OUT = Path("/tmp/ether-plus")
CSS = 24
DRAW = 6
OUT_S = 3
PAD = 4  # tight pad; CSS adds the cyan ring
S = (CSS + PAD * 2) * DRAW

def C(css: float) -> int:
    return max(1, int(round(css * DRAW)))

def img(a):
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA")

def gauss(im, r):
    return im.filter(ImageFilter.GaussianBlur(radius=max(0.01, r)))

def plus_mask(size, cx, cy, arm_len, arm_w, end_r):
    im = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((cx - arm_len, cy - arm_w, cx + arm_len, cy + arm_w), radius=end_r, fill=255)
    d.rounded_rectangle((cx - arm_w, cy - arm_len, cx + arm_w, cy + arm_len), radius=end_r, fill=255)
    return im

def rgba_from_mask(mask, rgb, alpha_scale=1.0):
    a = np.array(mask, dtype=np.float32) * alpha_scale
    out = np.zeros((mask.size[1], mask.size[0], 4), dtype=np.float32)
    out[:, :, 0] = rgb[0]
    out[:, :, 1] = rgb[1]
    out[:, :, 2] = rgb[2]
    out[:, :, 3] = a
    return img(out)

def main():
    cx = cy = S // 2
    arm_len = C(10.8)
    arm_w = C(3.05)
    end_r = C(0.7)  # slightly squared, jewelry-cut rather than pill

    shape = plus_mask(S, cx, cy, arm_len, arm_w, end_r)
    # AA the edge a hair
    shape = gauss(shape, 0.45).point(lambda p: min(255, int(p * 1.08)))

    # Light axis, top-left
    yy, xx = np.mgrid[0:S, 0:S]
    t = ((xx - cx) + (yy - cy)).astype(np.float32)
    t = (t - t.min()) / (t.max() - t.min())

    GOLD_HI = np.array([255, 240, 196], dtype=np.float32)
    GOLD    = np.array([232, 186, 86], dtype=np.float32)
    GOLD_MD = np.array([168, 116, 38], dtype=np.float32)
    GOLD_LO = np.array([78, 50, 14], dtype=np.float32)

    # Body fill
    col = np.zeros((S, S, 3), dtype=np.float32)
    # mostly mid gold, slightly lighter top-left
    col[:] = GOLD_MD
    col += (GOLD - GOLD_MD) * np.clip(1.15 - t * 1.4, 0, 1)[..., None]
    col += (GOLD_LO - col) * np.clip((t - 0.62) * 2.0, 0, 1)[..., None]
    rng = np.random.default_rng(3)
    col = np.clip(col + rng.normal(0, 2.2, col.shape), 0, 255)
    body = np.zeros((S, S, 4), dtype=np.float32)
    body[:, :, :3] = col
    body[:, :, 3] = np.array(shape, dtype=np.float32)
    body_im = img(body)

    # Classic emboss edges: shift the mask
    def shift(src, dx, dy):
        canvas = Image.new("L", (S, S), 0)
        canvas.paste(src, (dx, dy))
        return canvas

    ox, oy = C(0.55), C(0.55)
    # Highlight edge = pixels in shape but not in the BR-shifted shape (top-left lip)
    hi_edge = ImageChops.subtract(shape, shift(shape, ox, oy))
    hi_edge = gauss(hi_edge, 0.4)
    # Shadow edge = pixels in shape but not in the TL-shifted shape (bottom-right lip)
    sh_edge = ImageChops.subtract(shape, shift(shape, -ox, -oy))
    sh_edge = gauss(sh_edge, 0.4)

    hi_im = rgba_from_mask(hi_edge, (255, 246, 210), 0.92)
    sh_im = rgba_from_mask(sh_edge, (48, 30, 8), 0.78)

    # Inner groove: a thin dark line inset, then a thin light line — engraved look
    k = C(0.7) * 2 + 1
    if k < 3:
        k = 3
    if k % 2 == 0:
        k += 1
    inset = shape.filter(ImageFilter.MinFilter(k))
    groove = ImageChops.subtract(shape.filter(ImageFilter.MinFilter(max(3, k - 2))), inset)
    groove = gauss(groove, 0.35)
    groove_im = rgba_from_mask(groove, (92, 62, 20), 0.55)

    # Outer dark stroke just outside / on the rim for contrast on cyan
    dil = shape.filter(ImageFilter.MaxFilter(3))
    stroke = ImageChops.subtract(dil, inset)
    stroke = ImageChops.subtract(stroke, ImageChops.subtract(shape, inset))
    # simpler stroke: dilate minus shape, then also a bit on the edge
    outer = ImageChops.subtract(dil, shape)
    outer = gauss(outer, 0.35)
    stroke_im = rgba_from_mask(outer, (36, 22, 6), 0.85)

    # Tight center spark (small, not an L-shaped smear)
    spark = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(spark)
    sr = C(0.85)
    hx, hy = cx - C(0.45), cy - C(0.45)
    sd.ellipse((hx - sr, hy - sr, hx + sr, hy + sr), fill=(255, 252, 240, 220))
    spark = gauss(spark, C(0.28))
    sa = np.array(spark)
    sa[:, :, 3] = (sa[:, :, 3].astype(np.float32) * (np.array(shape) / 255.0) * 0.95).astype(np.uint8)
    spark = img(sa)

    # Tight gold halo (very small)
    halo_a = gauss(shape, C(1.15))
    halo = np.zeros((S, S, 4), dtype=np.float32)
    halo[:, :, :3] = (240, 196, 96)
    halo[:, :, 3] = np.array(halo_a, dtype=np.float32) * 0.32 * (1.0 - np.array(shape, dtype=np.float32) / 255.0)
    halo_im = img(halo)

    # Short contact shadow
    shadow = np.zeros((S, S, 4), dtype=np.float32)
    sha = gauss(shape, C(0.9))
    shadow[:, :, 3] = np.array(sha, dtype=np.float32) * 0.38
    sh_im2 = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sh_im2.alpha_composite(img(shadow), (C(0.3), C(0.45)))

    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    for L in (sh_im2, halo_im, stroke_im, body_im, sh_im, hi_im, groove_im, spark):
        canvas.alpha_composite(L)

    canvas.save(OUT / "plus-6x.png")
    out_px = (CSS + PAD * 2) * OUT_S
    final = canvas.resize((out_px, out_px), Image.Resampling.LANCZOS)
    final.save(OUT / "ui_etherit_plus.png")
    final.save(OUT / "ui_etherit_plus.webp", "WEBP", quality=92, method=6)
    print("webp", (OUT / "ui_etherit_plus.webp").stat().st_size, final.size)

    def board(im, scale, name, with_gem=False):
        pad = 20
        W, H = im.width + pad * 2, im.height + pad * 2
        bg = Image.new("RGBA", (W, H), (18, 28, 31, 255))
        if with_gem:
            d = ImageDraw.Draw(bg)
            gc = (W // 2, H // 2)
            R = im.width // 2 - 2
            d.ellipse((gc[0]-R-8, gc[1]-R-8, gc[0]+R+8, gc[1]+R+8), fill=(16, 56, 62, 255))
            d.polygon([(gc[0], gc[1]-R), (gc[0]+R, gc[1]), (gc[0], gc[1]+R), (gc[0]-R, gc[1])], fill=(48, 186, 198, 255))
            d.polygon([(gc[0], gc[1]-int(R*0.55)), (gc[0]+int(R*0.55), gc[1]), (gc[0], gc[1])], fill=(170, 245, 240, 220))
        bg.alpha_composite(im, (pad, pad))
        if scale != 1:
            bg = bg.resize((bg.width * scale, bg.height * scale), Image.Resampling.NEAREST)
        bg.save(OUT / name)
        print("wrote", name, bg.size)

    board(final, 3, "preview-3x-x3.png")
    css = final.resize((out_px // OUT_S, out_px // OUT_S), Image.Resampling.LANCZOS)
    board(css, 8, "preview-1x-x8.png")
    board(final, 3, "preview-on-gem.png", with_gem=True)

if __name__ == "__main__":
    main()
