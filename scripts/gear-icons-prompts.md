# Иконки наборного снаряжения: промпты

Размер: квадрат 1024×1024 (потом ужимается до 256×256 webp). Фон: тёмный, почти чёрный, однородный, без рамки и скруглённого квадрата.
Предмет один, по центру, без рук и персонажа, без текста.

## Общий префикс (вставлять в начало каждого промпта)

single game inventory item icon, centered, dark near-black plain background, no frame, no text, no hands, no character, dark techno-fantasy, sci-fi mechanical design, angular segmented plating, glowing circuit lines, energy cores, exposed cables, thin gold inlay, highly detailed concept art,

## Комплекты (добавлять после префикса вместе с предметом)

| Комплект (zoneId) | Тема и цвет |
|---|---|
| abyss_foundries «Горн Бездны» | чёрное закопчённое железо, раскалённые трещины шлака, янтарно-оранжевое свечение, литейные поршни |
| mute_archives «Немой Канон» | матовая сталь и серебро, фиолетовые руны, символ закрытого глаза, свитки-пластины, тишина |
| rift_keel «Клятва Киля» | ржаво-синяя морская сталь, заклёпки, цепи и якорные узлы, бирюзово-зелёное свечение разлома |
| mirror_cortex «Лик Кортекса» | зеркальное стекло и хром, призматические блики, нейросетевые линии, пурпурно-голубое свечение |
| black_meridian «Обет Меридиана» | чёрный металл и золото, кольцо затмения, орбитальные дуги, холодное белое-золотое свечение |

## Броня (8 слотов × 4 комплекта, кроме abyss_foundries: у него остаются текущие иконки)

Имя файла: `<zoneId>_<слот>.png`, например `mute_archives_helm.png`.

| Слот | Описание предмета |
|---|---|
| helm | power armor helmet with visor slit and energy core |
| amulet | heavy mechanical pendant amulet on a chain with a glowing core |
| shoulders | pair of large pauldron shoulder plates |
| chest | chest cuirass armor piece with a reactor core |
| gloves | pair of armored gauntlets with glowing knuckle circuits |
| belt | armored belt with a large buckle plate and energy cells |
| legs | pair of armored leg greaves cuisses with mechanical knee joints |
| boots | pair of armored boots with thruster vents |

## Оружие (5 классов × 2 руки × 5 комплектов = 50 картинок)

Имя файла: `<zoneId>_<mainhand|offhand>_<classId>.png`, например `mute_archives_mainhand_void_herald.png`.
Предмет повёрнут по диагонали остриём вверх (щиты, сферы и реликвии прямо). Цвет и материал берутся из таблицы комплектов.

| Класс (classId) | mainhand | offhand |
|---|---|---|
| guardian (Страж Эона, тяжёлый защитник) | heavy broadsword with exposed gears | large tower shield with a central reactor core |
| void_herald (Вестница Пустоты, маг) | mage staff with floating rotating rings around an energy sphere | floating energy orb held in a mechanical cradle |
| dawn_blade (Клинок Рассвета, быстрый воин света) | slim long energy sword with a glowing edge | short parrying energy blade with a small guard |
| star_priest (Жрец Звёзд, поддержка) | scepter with a radiant star-shaped head | sacred relic lantern reliquary with a floating star |
| ether_shadow (Тень Эфира, убийца) | curved assassin dagger with a monomolecular edge | second curved assassin dagger, mirrored design |

## Как собрать промпт

`<общий префикс> <тема комплекта>, <описание предмета>`

Пример: `single game inventory item icon, ... thin gold inlay, highly detailed concept art, matte steel and silver, violet runes, closed-eye sigil, scroll plates, silence, power armor helmet with visor slit and energy core`

## Подключение

Положить все png в одну папку и запустить:

    python3 scripts/prepare-gear-icons.py <папка>

Скрипт сделает `public/art/item_hunt_<...>.webp` 256×256 и допишет имена в `HUNT_ICON_FILES` в `public/index.html`.
