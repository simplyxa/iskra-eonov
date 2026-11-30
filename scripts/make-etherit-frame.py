#!/usr/bin/env python3
"""ui_etherit_frame.webp — 9-slice HUD badge built from ui_modal_frame textures."""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance

MODAL = Path("/workspace/aeonira-repo/public/art/ui_modal_frame.webp")
OUT = Path("/tmp/ether-badge")

# CSS pixels
GLOW = 8
BODY_H = 40
LEFT = 42
MID = 64
RIGHT = 48
DRAW = 6
OUT_S = 3

def C(css: float) -> int:
    return int(round(css * DRAW))

W, H = C(GLOW + LEFT + MID + RIGHT + GLOW), C(GLOW + BODY_H + GLOW)

def arr(im: Image.Image) -> np.ndarray:
    return np.array(im.convert("RGBA"))

def img(a: np.ndarray) -> Image.Image:
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA")

def gauss(im: Image.Image, r: float) -> Image.Image:
    return im.filter(ImageFilter.GaussianBlur(radius=max(0.01, r)))

def glow_from(alpha_src: Image.Image, color, blur, strength) -> Image.Image:
    a = alpha_src.split()[-1] if alpha_src.mode == "RGBA" else alpha_src.convert("L")
    a = gauss(a, blur).point(lambda p, s=strength: min(255, int(p * s)))
    layer = Image.new("RGBA", alpha_src.size, tuple(color) + (0,))
    layer.putalpha(a)
    return layer

def stadium(size, box, radius=None) -> Image.Image:
    im = Image.new("L", size, 0)
    x0, y0, x1, y1 = box
    if radius is None:
        radius = (y1 - y0) / 2
    ImageDraw.Draw(im).rounded_rectangle((x0, y0, x1 - 1, y1 - 1), radius=radius, fill=255)
    return im

def isolate_medallion(modal: Image.Image) -> Image.Image:
    # True geometric center of the TL gem (not the upper-left flare).
    cx, cy = 127, 112
    R = 80
    canvas = Image.new("RGBA", (R * 2, R * 2), (0, 0, 0, 0))
    canvas.paste(modal, (R - cx, R - cy))
    a = arr(canvas)
    H0, W0 = a.shape[:2]
    yy = np.arange(H0)[:, None]
    xx = np.arange(W0)[None, :]
    d = np.sqrt((xx - W0 / 2) ** 2 + (yy - H0 / 2) ** 2)
    # Just outside the gold ring; keeps diagonal studs, drops the rails.
    r_hard, r_soft = 54.0, 64.0
    m = np.clip((r_soft - d) / (r_soft - r_hard), 0, 1)
    a = a.copy()
    a[:, :, 3] = (a[:, :, 3].astype(np.float32) * m).astype(np.uint8)
    gem = img(a)
    bbox = gem.getbbox()
    if bbox:
        pad = 6
        x0, y0, x1, y1 = bbox
        gem = gem.crop((max(0, x0 - pad), max(0, y0 - pad), min(W0, x1 + pad), min(H0, y1 + pad)))
    gem.save(OUT / "gem-medallion.png")
    return gem

def rail_lip(modal: Image.Image) -> Image.Image:
    # Outer gold engraved lip of the top rail (no inner hole / cyan wash).
    return modal.crop((168, 52, 300, 88))

def tile_h(tile: Image.Image, width: int) -> Image.Image:
    out = Image.new("RGBA", (width, tile.height), (0, 0, 0, 0))
    x, even = 0, True
    while x < width:
        piece = tile if even else tile.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        out.paste(piece, (x, 0))
        x += tile.width
        even = not even
    return out.crop((0, 0, width, tile.height))

def build_body(modal: Image.Image, tw: int, th: int) -> Image.Image:
    """Dark recessed trough with authentic gold-filigree lips on top and bottom."""
    body = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
    a = np.zeros((th, tw, 4), dtype=np.float32)
    yy = np.linspace(-1, 1, th)
    # Metal trough: darker at edges, slight cyan sheen in the middle
    for i, v in enumerate(yy):
        edge = min(1.0, abs(v) ** 1.15)
        lift = math.exp(-0.5 * (v / 0.42) ** 2)
        col = np.array([10, 14, 16]) * (0.7 + 0.3 * (1 - edge)) + np.array([16, 38, 40]) * (0.22 * lift)
        a[i, :, :3] = np.clip(col, 0, 255)
        a[i, :, 3] = 255
    # Fine grain so the trough isn't a flat fill
    rng = np.random.default_rng(42)
    grain = rng.normal(0, 4.5, (th, tw, 3))
    a[:, :, :3] = np.clip(a[:, :, :3] + grain, 0, 255)
    body = img(a)

    lip = rail_lip(modal)
    # Scale lip to a rim height of ~6.4 CSS px
    rim_h = max(2, C(6.4))
    lip_s = lip.resize((max(2, int(lip.width * rim_h / lip.height)), rim_h), Image.Resampling.LANCZOS)
    # Slightly warm/contrast so it stays readable at HUD size
    lip_s = ImageEnhance.Contrast(lip_s).enhance(1.16)
    lip_s = ImageEnhance.Brightness(ImageEnhance.Color(lip_s).enhance(1.08)).enhance(1.10)
    band = tile_h(lip_s, tw)
    # Fade the lip's inner edge into the trough so it doesn't form a hard band
    ba = arr(band).astype(np.float32)
    fade = np.linspace(1, 0.15, rim_h)[:, None]
    ba[:, :, 3] *= fade
    band = img(ba)

    top = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
    top.paste(band, (0, 0), band)
    bot = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
    bot.paste(band.transpose(Image.Transpose.FLIP_TOP_BOTTOM), (0, th - rim_h), band)

    body.alpha_composite(top)
    body.alpha_composite(bot)

    # Thin cyan hairline just inside each lip
    d = ImageDraw.Draw(body)
    y_hi = rim_h - max(1, C(0.45))
    y_lo = th - rim_h + max(1, C(0.45))
    d.line((0, y_hi, tw, y_hi), fill=(80, 220, 214, 150), width=max(1, C(0.35)))
    d.line((0, y_lo, tw, y_lo), fill=(80, 220, 214, 130), width=max(1, C(0.35)))
    # Outer gold edge highlight
    d.line((0, 0, tw, 0), fill=(248, 226, 170, 160), width=max(1, C(0.4)))
    d.line((0, th - 1, tw, th - 1), fill=(120, 84, 36, 180), width=max(1, C(0.4)))
    return body

def draw_well(base: Image.Image, cx: int, cy: int, well_r: int) -> Image.Image:
    layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.ellipse((cx - well_r, cy - well_r, cx + well_r, cy + well_r), fill=(5, 8, 10, 250))
    shadow = Image.new("RGBA", base.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).ellipse(
        (cx - well_r, cy - well_r, cx + well_r, cy + well_r),
        outline=(0, 0, 0, 210),
        width=max(2, C(1.0)),
    )
    shadow = gauss(shadow, C(0.7))
    bezel = Image.new("RGBA", base.size, (0, 0, 0, 0))
    bd = ImageDraw.Draw(bezel)
    r0 = well_r + C(1.7)
    r1 = well_r + C(0.25)
    bd.ellipse((cx - r0, cy - r0, cx + r0, cy + r0), outline=(248, 224, 156, 250), width=max(2, C(1.05)))
    bd.ellipse(
        (cx - r0 + C(0.65), cy - r0 + C(0.65), cx + r0 - C(0.65), cy + r0 - C(0.65)),
        outline=(110, 78, 32, 220),
        width=max(1, C(0.45)),
    )
    bd.ellipse((cx - r1, cy - r1, cx + r1, cy + r1), outline=(70, 210, 205, 200), width=max(1, C(0.38)))
    pr = max(1, C(0.7))
    dist = well_r + C(1.65)
    for deg in (0, 90, 180, 270):
        ang = math.radians(deg)
        px, py = cx + math.cos(ang) * dist, cy + math.sin(ang) * dist
        bd.ellipse((px - pr, py - pr, px + pr, py + pr), fill=(210, 255, 250, 235))
    g = Image.new("RGBA", base.size, (0, 0, 0, 0))
    gr = well_r + C(3)
    ImageDraw.Draw(g).ellipse((cx - gr, cy - gr, cx + gr, cy + gr), fill=(62, 200, 192, 65))
    g = gauss(g, C(1.5))
    out = base.copy()
    for L in (g, layer, shadow, bezel):
        out.alpha_composite(L)
    return out

def paste_c(dst: Image.Image, im: Image.Image, cx: int, cy: int) -> None:
    dst.alpha_composite(im, (int(round(cx - im.width / 2)), int(round(cy - im.height / 2))))

def main() -> None:
    modal = Image.open(MODAL).convert("RGBA")
    gem_src = isolate_medallion(modal)

    x0, y0 = C(GLOW), C(GLOW)
    x1, y1 = C(GLOW + LEFT + MID + RIGHT), C(GLOW + BODY_H)
    tw, th = x1 - x0, y1 - y0
    radius = th / 2

    skin = build_body(modal, tw + 2, th)
    skin.save(OUT / "bar-skin.png")

    bar = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    bar.paste(skin, (x0 - 1, y0))
    mask = gauss(stadium((W, H), (x0, y0, x1, y1), radius), 0.55)
    ba = arr(bar)
    ba[:, :, 3] = (ba[:, :, 3].astype(np.float32) * (np.array(mask) / 255.0)).astype(np.uint8)
    bar = img(ba)

    glow_c = glow_from(bar, (62, 200, 192), C(3.0), 0.78)
    glow_c2 = glow_from(bar, (140, 245, 236), C(1.25), 0.38)
    glow_g = glow_from(bar, (212, 162, 74), C(1.7), 0.20)
    sh = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sh.alpha_composite(glow_from(bar, (0, 0, 0), C(1.3), 0.42), (0, C(0.4)))

    canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for L in (sh, glow_c, glow_g, glow_c2, bar):
        canvas.alpha_composite(L)

    well_cx, well_cy = C(GLOW + LEFT / 2 + 0.2), C(GLOW + BODY_H / 2)
    canvas = draw_well(canvas, well_cx, well_cy, C(13.0))

    # Gem socket — slightly proud of the bar, nearly 1:1 with the source medallion
    gem_px = C(38)  # 38 CSS inside the 40px bar + 8px glow; points/glow can extend a little
    gem = gem_src.resize((gem_px, gem_px), Image.Resampling.LANCZOS)
    g1 = glow_from(gem, (62, 210, 205), C(2.4), 0.75)
    g2 = glow_from(gem, (200, 255, 250), C(1.0), 0.32)
    gem_cx = C(GLOW + LEFT + MID + RIGHT - 20.5)  # visually centered in the right cap
    gem_cy = C(GLOW + BODY_H / 2)
    # Dark seating disc under the gem so it looks set into the bar
    seat = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sr = C(16.5)
    ImageDraw.Draw(seat).ellipse(
        (gem_cx - sr, gem_cy - sr, gem_cx + sr, gem_cy + sr), fill=(8, 10, 12, 200)
    )
    seat = gauss(seat, C(0.6))
    canvas.alpha_composite(seat)
    paste_c(canvas, g1, gem_cx, gem_cy)
    paste_c(canvas, g2, gem_cx, gem_cy)
    paste_c(canvas, gem, gem_cx, gem_cy)

    canvas.save(OUT / "frame-6x.png")
    out_w, out_h = W * OUT_S // DRAW, H * OUT_S // DRAW
    final = canvas.resize((out_w, out_h), Image.Resampling.LANCZOS)
    final.save(OUT / "ui_etherit_frame.png")
    final.save(OUT / "ui_etherit_frame.webp", "WEBP", quality=90, method=6)
    print("webp", (OUT / "ui_etherit_frame.webp").stat().st_size, "px", final.size)

    def preview(im, scale, name):
        bg = Image.new("RGBA", (im.width + 48, im.height + 48), (18, 28, 31, 255))
        bg.alpha_composite(im, (24, 24))
        if scale != 1:
            bg = bg.resize((bg.width * scale, bg.height * scale), Image.Resampling.NEAREST)
        bg.save(OUT / name)
        print("preview", name, bg.size)

    preview(final, 1, "preview-3x.png")
    preview(final, 2, "preview-3x-zoom.png")
    css = final.resize((out_w // OUT_S, out_h // OUT_S), Image.Resampling.LANCZOS)
    preview(css, 4, "preview-1x-x4.png")

    guide = final.copy()
    d = ImageDraw.Draw(guide)
    def s(v): return int(round(v * OUT_S))
    left, right = s(GLOW + LEFT), out_w - s(GLOW + RIGHT)
    top, bot = s(GLOW + 7), out_h - s(GLOW + 7)
    d.line((left, 0, left, out_h), fill=(255, 0, 0, 200))
    d.line((right, 0, right, out_h), fill=(255, 0, 0, 200))
    d.line((0, top, out_w, top), fill=(0, 255, 0, 200))
    d.line((0, bot, out_w, bot), fill=(0, 255, 0, 200))
    guide.save(OUT / "slice-guide.png")
    print("border-image-slice:", f"{top} {out_w-right} {out_h-bot} {left}")
    print("border-image-width css:", f"{GLOW+7}px {GLOW+RIGHT}px {GLOW+7}px {GLOW+LEFT}px")

if __name__ == "__main__":
    main()
