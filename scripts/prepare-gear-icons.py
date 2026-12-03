#!/usr/bin/env python3
"""Ужимает иконки снаряжения до 256x256 webp и регистрирует их в HUNT_ICON_FILES.

Имена входных файлов: <zoneId>_<slot>.png  или  <zoneId>_<slot>_<classId>.png
Использование: python3 scripts/prepare-gear-icons.py <папка_с_png>
"""
import re
import sys
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ART = ROOT / "public" / "art"
HTML = ROOT / "public" / "index.html"
ZONES = ["abyss_foundries", "mute_archives", "rift_keel", "mirror_cortex", "black_meridian"]
SLOTS = ["helm", "amulet", "shoulders", "chest", "gloves", "belt", "legs", "boots", "mainhand", "offhand"]
CLASSES = ["guardian", "void_herald", "dawn_blade", "star_priest", "ether_shadow"]
NAME = re.compile(r"^(?P<z>%s)_(?P<s>%s)(?:_(?P<c>%s))?$" % ("|".join(ZONES), "|".join(SLOTS), "|".join(CLASSES)))


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1])
    ids = []
    for f in sorted(src.iterdir()):
        if f.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
            continue
        m = NAME.match(f.stem)
        if not m:
            print("пропуск (имя не подходит):", f.name)
            continue
        weapon = m["s"] in ("mainhand", "offhand")
        if weapon != bool(m["c"]):
            print("пропуск (класс нужен только оружию):", f.name)
            continue
        icon_id = "hunt_" + f.stem
        im = Image.open(f).convert("RGB")
        w, h = im.size
        side = min(w, h)
        im = im.crop(((w - side) // 2, (h - side) // 2, (w + side) // 2, (h + side) // 2)).resize((256, 256), Image.LANCZOS)
        im.save(ART / ("item_" + icon_id + ".webp"), "WEBP", quality=82)
        ids.append(icon_id)
        print("ok", icon_id)
    html = HTML.read_text(encoding="utf-8")
    m = re.search(r"const HUNT_ICON_FILES = new Set\(\[(.*?)\]\);", html, re.S)
    if not m:
        sys.exit("HUNT_ICON_FILES не найден в index.html")
    have = set(re.findall(r'"([a-z0-9_]+)"', m.group(1)))
    allids = sorted(have | set(ids))
    body = ",\n  ".join('"%s"' % i for i in allids)
    new = "const HUNT_ICON_FILES = new Set([\n  %s\n]);" % body if allids else "const HUNT_ICON_FILES = new Set([]);"
    HTML.write_text(html[:m.start()] + new + html[m.end():], encoding="utf-8")
    print("в списке иконок: %d" % len(allids))


if __name__ == "__main__":
    main()
