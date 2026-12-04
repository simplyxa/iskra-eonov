#!/usr/bin/env python3
"""Generate ui_etherit_frame.webp — 9-slice ornate HUD badge frame at 3x."""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageChops

# CSS pixels
GLOW = 8
BODY_H = 40
LEFT = 38   # rounded cap + icon well (non-stretch)
MID = 72    # stretchable trough
RIGHT = 44  # plus gem socket (non-stretch)

# Draw at 6x CSS, save at 3x CSS
DRAW = 6
OUT = 3

def px(css: float) -> int:
    return int(round(css * DRAW))

W = px(GLOW + LEFT + MID + RIGHT + GLOW)
H = px(GLOW + BODY_H + GLOW)
print(f"draw {W}x{H} (6x), out {W * OUT // DRAW}x{H * OUT // DRAW} (3x)")

# Palette — matched to ui_modal_frame / game gold+cyan
GOLD_HI = (248, 230, 176)
GOLD    = (212, 162, 74)
GOLD_MD = (176, 128, 52)
GOLD_LO = (92, 64, 24)
GOLD_DK = (48, 32, 12)
BRONZE  = (58, 42, 22)
METAL   = (28, 22, 16)
TROUGH  = (8, 12, 14)
CYAN_HI = (210, 255, 252)
CYAN    = (92, 232, 224)
CYAN_MD = (62, 200, 192)
CYAN_LO = (20, 110, 108)
CYAN_DK = (8, 48, 48)

def rgba(rgb, a=255):
    return (int(rgb[0]), int(rgb[1]), int(rgb[2]), int(a))

def blank(w=W, h=H):
    return Image.new("RGBA", (w, h), (0, 0, 0, 0))

def gauss(im, r):
    if r <= 0:
        return im
    return im.filter(ImageFilter.GaussianBlur(radius=r))

def tinted_glow(mask_l, color, blur, strength=1.0):
    """mask_l: L image or RGBA whose alpha/luma defines the shape."""
    if mask_l.mode == "RGBA":
        a = mask_l.split()[-1]
    elif mask_l.mode == "L":
        a = mask_l
    else:
        a = mask_l.convert("L")
    a = gauss(a, blur)
    if strength != 1.0:
        a = a.point(lambda p: min(255, int(p * strength)))
    layer = Image.new("RGBA", a.size, rgba(color, 0))
    layer.putalpha(a)
    return layer

def over(base, *layers):
    out = base
    for L in layers:
        if L is None:
            continue
        out = Image.alpha_composite(out, L)
    return out

def fill_roundrect(size, box, radius, color):
    im = blank(*size)
    d = ImageDraw.Draw(im)
    d.rounded_rectangle(box, radius=radius, fill=rgba(color) if len(color) == 3 else color)
    return im

def stadium_box():
    x0 = px(GLOW)
    y0 = px(GLOW)
    x1 = px(GLOW + LEFT + MID + RIGHT)
    y1 = px(GLOW + BODY_H)
    r = (y1 - y0) // 2
    return (x0, y0, x1, y1, r)

def draw_body():
    x0, y0, x1, y1, r = stadium_box()
    size = (W, H)

    # --- outer glow (cyan + hint of gold) ---
    sil = fill_roundrect(size, (x0, y0, x1, y1), r, (255, 255, 255))
    glow_c = tinted_glow(sil, CYAN_MD, blur=px(3.2), strength=0.85)
    glow_c2 = tinted_glow(sil, CYAN, blur=px(1.4), strength=0.55)
    glow_g = tinted_glow(sil, GOLD, blur=px(2.0), strength=0.28)

    # slightly tighter contact shadow
    shadow = tinted_glow(sil, (0, 0, 0), blur=px(1.2), strength=0.55)
    # offset shadow down a tad
    sh = blank()
    sh.paste(shadow, (0, px(0.5)), shadow)

    # --- metal body with vertical bevel gradient ---
    body = blank()
    # We'll paint a stadium then multiply a vertical metal gradient
    shape = fill_roundrect(size, (x0, y0, x1, y1), r, (255, 255, 255, 255))
    yy = np.linspace(0, 1, y1 - y0)
    # 3-stop bevel: highlight, mid, dark
    grad = np.zeros((y1 - y0, 3), dtype=np.float32)
    for i, t in enumerate(yy):
        if t < 0.18:
            u = t / 0.18
            c = (1 - u) * np.array(GOLD_HI) + u * np.array(GOLD)
        elif t < 0.45:
            u = (t - 0.18) / 0.27
            c = (1 - u) * np.array(GOLD) + u * np.array(BRONZE)
        elif t < 0.72:
            u = (t - 0.45) / 0.27
            c = (1 - u) * np.array(BRONZE) + u * np.array(METAL)
        else:
            u = (t - 0.72) / 0.28
            c = (1 - u) * np.array(METAL) + u * np.array(GOLD_DK)
        grad[i] = c
    metal = np.zeros((H, W, 4), dtype=np.uint8)
    # only inside bbox for speed
    for y in range(y0, y1):
        metal[y, x0:x1, :3] = grad[y - y0]
        metal[y, x0:x1, 3] = 255
    metal_im = Image.fromarray(metal, "RGBA")
    # mask to stadium
    metal_im.putalpha(ImageChops.multiply(metal_im.split()[-1], shape.split()[-1]))

    # inner inset trough
    inset = px(4.0)
    tx0, ty0 = x0 + inset, y0 + inset
    tx1, ty1 = x1 - inset, y1 - inset
    tr = max(1, (ty1 - ty0) // 2)
    trough = fill_roundrect(size, (tx0, ty0, tx1, ty1), tr, TROUGH + (255,))
    # slight inner vignette
    tw, th = tx1 - tx0, ty1 - ty0
    vig = np.zeros((H, W, 4), dtype=np.uint8)
    ys = np.linspace(-1, 1, th)
    # vertical slightly lighter in the middle of the trough for depth
    for i, v in enumerate(ys):
        # darker near edges, slightly lifted mid (aether sheen)
        edge = min(1.0, abs(v) ** 1.4)
        lift = 1.0 - edge
        col = np.array(TROUGH) + lift * np.array([10, 28, 28]) + edge * np.array([0, 0, 0])
        vig[ty0 + i, tx0:tx1, :3] = np.clip(col, 0, 255)
        vig[ty0 + i, tx0:tx1, 3] = 255
    vig_im = Image.fromarray(vig, "RGBA")
    tmask = fill_roundrect(size, (tx0, ty0, tx1, ty1), tr, (255, 255, 255, 255))
    vig_im.putalpha(ImageChops.multiply(vig_im.split()[-1], tmask.split()[-1]))

    # gold inner rim (between body and trough)
    rim_outer = fill_roundrect(size, (x0 + px(1.2), y0 + px(1.2), x1 - px(1.2), y1 - px(1.2)), r - px(1.2), GOLD + (255,))
    rim_cut = fill_roundrect(size, (x0 + px(2.4), y0 + px(2.4), x1 - px(2.4), y1 - px(2.4)), max(1, r - px(2.4)), (0, 0, 0, 0))
    # actually draw ring by subtracting
    rim = blank()
    d = ImageDraw.Draw(rim)
    d.rounded_rectangle((x0 + px(1.15), y0 + px(1.15), x1 - px(1.15), y1 - px(1.15)), radius=r - px(1.15), outline=rgba(GOLD_HI, 230), width=max(1, px(0.55)))
    d.rounded_rectangle((x0 + px(1.7), y0 + px(1.7), x1 - px(1.7), y1 - px(1.7)), radius=r - px(1.7), outline=rgba(GOLD_MD, 200), width=max(1, px(0.55)))
    # cyan hairline just inside gold rim
    d.rounded_rectangle((x0 + px(2.5), y0 + px(2.5), x1 - px(2.5), y1 - px(2.5)), radius=max(1, r - px(2.5)), outline=rgba(CYAN_MD, 200), width=max(1, px(0.45)))
    d.rounded_rectangle((x0 + px(3.0), y0 + px(3.0), x1 - px(3.0), y1 - px(3.0)), radius=max(1, r - px(3.0)), outline=rgba(CYAN_HI, 90), width=max(1, px(0.3)))

    # subtle inner gold edge on the trough
    d.rounded_rectangle((tx0, ty0, tx1, ty1), radius=tr, outline=rgba(GOLD_LO, 160), width=max(1, px(0.4)))

    # filigree: horizontal inlaid traces in the mid band only (stretch-safe)
    mid_x0 = px(GLOW + LEFT)
    mid_x1 = px(GLOW + LEFT + MID)
    traces = blank()
    td = ImageDraw.Draw(traces)
    # two slim gold wires near top and bottom of trough, horizontal, with tiny cyan ticks
    for ycss, col, wcss in (
        (GLOW + 7.2, rgba(GOLD, 180), 0.35),
        (GLOW + BODY_H - 7.2, rgba(GOLD_MD, 170), 0.35),
        (GLOW + 8.3, rgba(CYAN_MD, 140), 0.28),
        (GLOW + BODY_H - 8.3, rgba(CYAN_LO, 130), 0.28),
    ):
        y = px(ycss)
        td.line((mid_x0, y, mid_x1, y), fill=col, width=max(1, px(wcss)))

    # short circuit 'brackets' at the mid edges (near caps), not in the far-stretch center
    def bracket(x, flip):
        # small L / C circuit mark
        y1b = px(GLOW + 7.2)
        y2b = px(GLOW + BODY_H - 7.2)
        dir = -1 if flip else 1
        x2 = x + dir * px(5)
        td.line((x, y1b, x2, y1b), fill=rgba(GOLD_HI, 200), width=max(1, px(0.4)))
        td.line((x, y2b, x2, y2b), fill=rgba(GOLD_HI, 200), width=max(1, px(0.4)))
        td.line((x2, y1b, x2, y1b + px(3)), fill=rgba(CYAN, 180), width=max(1, px(0.35)))
        td.line((x2, y2b, x2, y2b - px(3)), fill=rgba(CYAN, 180), width=max(1, px(0.35)))

    bracket(mid_x0 + px(2), flip=False)
    bracket(mid_x1 - px(2), flip=True)

    composed = over(blank(), sh, glow_c, glow_g, glow_c2, metal_im, vig_im, rim, traces)
    return composed, (x0, y0, x1, y1, r, tx0, ty0, tx1, ty1, tr)

def draw_icon_well(base, geom):
    x0, y0, x1, y1, r, *_ = geom
    # well centered in the left cap
    cx = px(GLOW + LEFT / 2 + 0.5)
    cy = px(GLOW + BODY_H / 2)
    well_r = px(13.2)  # 26.4 css diameter, icon is 24

    layer = blank()
    d = ImageDraw.Draw(layer)

    # recessed disc
    d.ellipse((cx - well_r, cy - well_r, cx + well_r, cy + well_r), fill=rgba((4, 8, 10), 240))
    # inner shadow ring
    d.ellipse((cx - well_r, cy - well_r, cx + well_r, cy + well_r), outline=rgba((0, 0, 0), 180), width=max(1, px(0.8)))

    # gold bezel (two-tone)
    bezel_r = well_r + px(1.6)
    ring = blank()
    rd = ImageDraw.Draw(ring)
    rd.ellipse((cx - bezel_r, cy - bezel_r, cx + bezel_r, cy + bezel_r), outline=rgba(GOLD_HI, 240), width=max(1, px(1.15)))
    rd.ellipse((cx - bezel_r + px(0.7), cy - bezel_r + px(0.7), cx + bezel_r - px(0.7), cy + bezel_r - px(0.7)), outline=rgba(GOLD_LO, 200), width=max(1, px(0.5)))
    # cyan pip ring
    pip_r = well_r + px(0.15)
    rd.ellipse((cx - pip_r, cy - pip_r, cx + pip_r, cy + pip_r), outline=rgba(CYAN_MD, 160), width=max(1, px(0.35)))

    # four cyan pips at compass points
    pr = px(0.85)
    dist = well_r + px(1.55)
    for ang in (0, 90, 180, 270):
        a = math.radians(ang)
        px_ = cx + math.cos(a) * dist
        py_ = cy + math.sin(a) * dist
        rd.ellipse((px_ - pr, py_ - pr, px_ + pr, py_ + pr), fill=rgba(CYAN_HI, 230))

    # faint aether glow inside the well
    well_glow = blank()
    gd = ImageDraw.Draw(well_glow)
    gr = well_r - px(1)
    gd.ellipse((cx - gr, cy - gr, cx + gr, cy + gr), fill=rgba(CYAN_LO, 70))
    well_glow = gauss(well_glow, px(1.2))

    return over(base, well_glow, layer, ring)

def star_polygon(cx, cy, outer, inner, n=8, rot=0.0):
    pts = []
    for i in range(n * 2):
        ang = rot + i * math.pi / n - math.pi / 2
        rad = outer if i % 2 == 0 else inner
        # longer on cardinals: already outer on even
        pts.append((cx + rad * math.cos(ang), cy + rad * math.sin(ang)))
    return pts

def diamond(cx, cy, rx, ry):
    return [(cx, cy - ry), (cx + rx, cy), (cx, cy + ry), (cx - rx, cy)]

def draw_plus_socket(base, geom):
    # gem centered in the right cap
    cx = px(GLOW + LEFT + MID + RIGHT / 2)
    cy = px(GLOW + BODY_H / 2)

    layer = blank()
    d = ImageDraw.Draw(layer)

    # dark circular plate slightly larger than body to seat the star
    plate_r = px(17.5)
    # plate glow
    g = blank()
    ImageDraw.Draw(g).ellipse((cx - plate_r, cy - plate_r, cx + plate_r, cy + plate_r), fill=rgba(CYAN, 160))
    g = gauss(g, px(3.0))

    # bronze disc under the star
    d.ellipse((cx - plate_r + px(1.5), cy - plate_r + px(1.5), cx + plate_r - px(1.5), cy + plate_r - px(1.5)), fill=rgba(METAL, 255))

    # 8-point gold star (4 long cardinal petals, 4 short diagonals)
    # Draw as two overlapping 4-point stars for nicer petal shapes
    def four_star(outer, inner, rot, fill, outline=None, width=1):
        pts = star_polygon(cx, cy, outer, inner, n=4, rot=rot)
        d.polygon(pts, fill=fill, outline=outline, width=width)

    four_star(px(19.2), px(8.4), 0, rgba(GOLD_LO, 255))
    four_star(px(18.4), px(7.8), 0, rgba(GOLD, 255))
    # highlight edge on upper petals
    four_star(px(18.4), px(7.8), math.pi / 4, rgba(GOLD_MD, 255))
    four_star(px(15.2), px(7.0), math.pi / 4, rgba(GOLD, 240))

    # gold rings
    for rad, col, wcss in (
        (px(10.6), rgba(GOLD_HI, 230), 0.7),
        (px(9.8), rgba(GOLD_LO, 200), 0.4),
        (px(8.6), rgba(CYAN_MD, 180), 0.35),
    ):
        d.ellipse((cx - rad, cy - rad, cx + rad, cy + rad), outline=col, width=max(1, px(wcss)))

    # cyan diamond gem
    gem = blank()
    gd = ImageDraw.Draw(gem)
    # glow behind gem
    gr = px(8.8)
    gd.ellipse((cx - gr, cy - gr, cx + gr, cy + gr), fill=rgba(CYAN, 200))
    gem = gauss(gem, px(1.6))

    gem2 = blank()
    g2 = ImageDraw.Draw(gem2)
    # faceted diamond
    g2.polygon(diamond(cx, cy, px(7.4), px(7.4)), fill=rgba(CYAN_LO, 255))
    g2.polygon(diamond(cx, cy, px(6.4), px(6.4)), fill=rgba(CYAN_MD, 255))
    # lighter upper facet
    g2.polygon([(cx, cy - px(6.4)), (cx + px(6.4), cy), (cx, cy)], fill=rgba(CYAN, 180))
    g2.polygon([(cx, cy - px(6.4)), (cx - px(6.4), cy), (cx, cy)], fill=rgba((140, 245, 240), 160))
    # lower darker facet
    g2.polygon([(cx, cy + px(6.4)), (cx + px(6.4), cy), (cx, cy)], fill=rgba((20, 90, 95), 160))
    # core
    cr = px(1.8)
    g2.ellipse((cx - cr, cy - cr, cx + cr, cy + cr), fill=rgba(CYAN_HI, 255))

    # cross flare
    flare = blank()
    fd = ImageDraw.Draw(flare)
    fw = max(1, px(0.7))
    fl = px(8.5)
    fd.line((cx - fl, cy, cx + fl, cy), fill=rgba(CYAN_HI, 220), width=fw)
    fd.line((cx, cy - fl, cx, cy + fl), fill=rgba(CYAN_HI, 220), width=fw)
    flare = gauss(flare, px(0.6))

    # thin gold edge on diamond
    g2.polygon(diamond(cx, cy, px(7.4), px(7.4)), outline=rgba(GOLD_HI, 200))

    # tiny gold studs on the short star points
    stud_r = px(0.7)
    for ang in (45, 135, 225, 315):
        a = math.radians(ang)
        sx = cx + math.cos(a) * px(14.0)
        sy = cy + math.sin(a) * px(14.0)
        d.ellipse((sx - stud_r, sy - stud_r, sx + stud_r, sy + stud_r), fill=rgba(GOLD_HI, 230))

    return over(base, g, layer, gem, gem2, flare)

def add_highlights(base):
    # specular stripe along the top edge of the body
    x0, y0, x1, y1, r = stadium_box()
    hi = blank()
    d = ImageDraw.Draw(hi)
    # top-left soft highlight arc
    d.arc((x0 + px(2.5), y0 + px(1.6), x0 + px(2.5) + px(28), y0 + px(1.6) + px(28)), start=200, end=300, fill=rgba((255, 245, 220), 140), width=max(1, px(0.7)))
    # long top highlight on the bar
    d.rounded_rectangle(
        (x0 + px(14), y0 + px(1.8), x1 - px(18), y0 + px(3.4)),
        radius=px(0.8),
        fill=rgba((255, 236, 190), 70),
    )
    hi = gauss(hi, px(0.5))
    return over(base, hi)

def main():
    out_dir = Path("/tmp/ether-badge")
    body, geom = draw_body()
    body = draw_icon_well(body, geom)
    body = draw_plus_socket(body, geom)
    body = add_highlights(body)

    # Downscale 6x -> 3x with Lanczos
    out_w = W * OUT // DRAW
    out_h = H * OUT // DRAW
    out = body.resize((out_w, out_h), Image.Resampling.LANCZOS)

    # Preview on hud background
    def preview(im, scale=1, name="preview"):
        bg = Image.new("RGBA", (im.width + 40, im.height + 40), (18, 28, 31, 255))
        # also a strip of the real hud color and a light one to check glow
        bg.paste(im, (20, 20), im)
        if scale != 1:
            bg = bg.resize((bg.width * scale, bg.height * scale), Image.Resampling.NEAREST)
        p = out_dir / f"{name}.png"
        bg.save(p)
        print("wrote", p, bg.size)

    preview(out, 1, "preview-3x")
    preview(out, 2, "preview-3x-zoom")
    # 1x css size
    css = out.resize((out_w * 1 // OUT, out_h * 1 // OUT), Image.Resampling.LANCZOS)
    preview(css, 3, "preview-1x-x3")

    # slice guide
    guide = out.copy()
    gd = ImageDraw.Draw(guide)
    # convert css slices to 3x
    def s(css):
        return int(round(css * OUT))
    left = s(GLOW + LEFT)
    right = out_w - s(GLOW + RIGHT)
    top = s(GLOW + 6)  # glow+rim ~6
    bot = out_h - s(GLOW + 6)
    gd.line((left, 0, left, out_h), fill=(255, 0, 0, 180), width=1)
    gd.line((right, 0, right, out_h), fill=(255, 0, 0, 180), width=1)
    gd.line((0, top, out_w, top), fill=(0, 255, 0, 180), width=1)
    gd.line((0, bot, out_w, bot), fill=(0, 255, 0, 180), width=1)
    guide.save(out_dir / "slice-guide.png")
    print("slices 3x:", dict(left=left, right_w=out_w - right, top=top, bottom=out_h - bot, size=(out_w, out_h)))
    print("border-image-slice:", f"{top} {out_w - right} {out_h - bot} {left}")
    print("border-image-width css:", f"{(GLOW+6)}px {GLOW+RIGHT}px {GLOW+6}px {GLOW+LEFT}px")

    webp = out_dir / "ui_etherit_frame.webp"
    out.save(webp, "WEBP", lossless=False, quality=90, method=6)
    print("webp", webp, webp.stat().st_size, out.size, out.mode)

    # also png for inspection
    out.save(out_dir / "ui_etherit_frame.png")

if __name__ == "__main__":
    main()
