#!/usr/bin/env python3
"""Готовит слои главной из картинок нейросети.

Что делает:
  * приводит каждый слой к 720x1280 (обрезка по центру, без искажений);
  * у слоёв far, mid, fore вырезает однотонный фон (по умолчанию #FF00FF) в прозрачность
    с мягким краем и убирает розовую кайму;
  * слой sky остаётся непрозрачным;
  * сохраняет в public/art как home_layer_<слой>.webp или home_layer_<слой>_<сезон>.webp.

Запуск:
  python3 scripts/prepare-layers.py ПАПКА_С_КАРТИНКАМИ --season winter

В папке ждёт файлы sky, far, mid, fore (png, jpg или webp). Нет какого-то слоя — он пропускается.
Параметры: --key FF00FF (цвет фона), --tol 70 (насколько близкие к фону цвета считать фоном),
--out public/art.
"""
import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

LAYERS = ["sky", "far", "mid", "fore"]
SIZE = (720, 1280)
SEASONS = ["winter", "spring", "summer", "autumn"]


def find(folder: Path, name: str):
    for ext in ("png", "webp", "jpg", "jpeg"):
        p = folder / f"{name}.{ext}"
        if p.exists():
            return p
    return None


def fit(img: Image.Image) -> Image.Image:
    """Cover-вписывание в 720x1280 с обрезкой по центру."""
    w, h = img.size
    scale = max(SIZE[0] / w, SIZE[1] / h)
    img = img.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
    left = (img.width - SIZE[0]) // 2
    top = (img.height - SIZE[1]) // 2
    return img.crop((left, top, left + SIZE[0], top + SIZE[1]))


def despill(rgb: np.ndarray, key: np.ndarray) -> np.ndarray:
    """Убирает цвет фона из пикселей: каналы, которые у фона «горят», не могут быть ярче остальных."""
    hi = key > 127
    lo = ~hi
    if not hi.any() or not lo.any():
        return rgb
    spill = np.clip(rgb[..., hi].mean(axis=2) - rgb[..., lo].max(axis=2), 0, None)
    out = rgb.copy()
    out[..., hi] = np.clip(out[..., hi] - spill[..., None], 0, 255)
    return out


def key_to_alpha(rgb: np.ndarray, key: np.ndarray, tol: float) -> np.ndarray:
    """Возвращает RGBA: фон цвета key становится прозрачным, края мягкие, кайма убрана."""
    rgb = rgb.astype(np.float32)
    dist = np.sqrt(((rgb - key) ** 2).sum(axis=2))
    lo, hi = tol * 0.55, tol * 1.35
    alpha = np.clip((dist - lo) / (hi - lo), 0.0, 1.0)
    a = np.maximum(alpha, 1e-3)[..., None]
    clean = np.clip((rgb - key * (1 - a)) / a, 0, 255)
    # Сглаженный край смешивает цвет фона с картинкой при полной непрозрачности:
    # у самой границы убираем остаток фона и съедаем один пиксель.
    transparent = Image.fromarray(((alpha < 0.5) * 255).astype(np.uint8))
    near = np.array(transparent.filter(ImageFilter.MaxFilter(7))) > 0
    band = near & (alpha >= 0.5)
    clean[band] = despill(clean, key)[band]
    shrunk = np.array(Image.fromarray((alpha * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(3))) / 255.0
    alpha = np.where(near, np.minimum(alpha, shrunk), alpha)
    clean = np.where(alpha[..., None] > 0.02, clean, 0)
    return np.dstack([clean, alpha * 255.0]).astype(np.uint8)


def feather_top(rgba: np.ndarray, px: int) -> np.ndarray:
    """Размывает верхний срез слоя: прозрачность растёт от нуля до единицы на px строк ниже края.
    Нужно для площади, которую нейросеть обрезает ровной линией у горизонта."""
    if px <= 0:
        return rgba
    alpha = rgba[..., 3].astype(np.float32) / 255.0
    opaque = alpha > 0.5
    has = opaque.any(axis=0)
    top = np.where(has, opaque.argmax(axis=0), 0)
    rows = np.arange(alpha.shape[0])[:, None]
    ramp = np.clip((rows - top[None, :]) / float(px), 0.0, 1.0)
    ramp = ramp * ramp * (3 - 2 * ramp)  # smoothstep
    out = rgba.copy()
    out[..., 3] = (alpha * np.where(has[None, :], ramp, 1.0) * 255.0).astype(np.uint8)
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folder", type=Path)
    ap.add_argument("--season", choices=SEASONS, help="сезон набора; без него слои общие для всех сезонов")
    ap.add_argument("--key", default="FF00FF", help="цвет фона в hex")
    ap.add_argument("--tol", type=float, default=70.0)
    ap.add_argument("--feather-fore", type=int, default=56, help="на сколько px размыть верхний срез слоя fore")
    ap.add_argument("--out", type=Path, default=Path(__file__).resolve().parent.parent / "public" / "art")
    args = ap.parse_args()

    key_hex = args.key.lstrip("#")
    if len(key_hex) != 6:
        print("--key должен быть вида FF00FF", file=sys.stderr)
        return 2
    key = np.array([int(key_hex[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)

    done = 0
    for name in LAYERS:
        src = find(args.folder, name)
        if not src:
            print(f"пропуск {name}: файла нет")
            continue
        img = fit(Image.open(src).convert("RGB"))
        rgb = np.array(img)
        if name == "sky":
            out_img = Image.fromarray(rgb, "RGB")
        else:
            rgba = key_to_alpha(rgb, key, args.tol)
            if name == "fore":
                rgba = feather_top(rgba, args.feather_fore)
            out_img = Image.fromarray(rgba, "RGBA")
        suffix = f"_{args.season}" if args.season else ""
        dst = args.out / f"home_layer_{name}{suffix}.webp"
        dst.parent.mkdir(parents=True, exist_ok=True)
        out_img.save(dst, "WEBP", quality=88, method=6)
        transparent = 0.0
        if out_img.mode == "RGBA":
            transparent = float((np.array(out_img)[..., 3] < 8).mean()) * 100
        print(f"{name}: {src.name} -> {dst.name} ({dst.stat().st_size // 1024} КБ, прозрачно {transparent:.0f}%)")
        done += 1
    if not done:
        print("ничего не найдено: нужны sky/far/mid/fore в папке", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
