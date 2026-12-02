# Слои главной: промты для нейросети

Главная собирается из четырёх слоёв, которые двигаются с разной скоростью при наклоне телефона.
Пока слоёв нет, игра показывает старую цельную картинку `home_plaza.webp`.

| Файл | Что внутри | Прозрачность | Глубина (px) |
|---|---|---|---|
| `sky` | небо, облака, золотая молния, дымка | нет | 3 |
| `far` | дальние парящие башни и острова, кольцо | да | 8 |
| `mid` | центральный шпиль на острове и два колосса | да | 16 |
| `fore` | круглая площадь и обломки блоков у краёв | да | 28 |

## Как делать

1. Откройте нейросеть в режиме редактирования картинки и загрузите `public/art/home_plaza.webp` как образ.
   Это главное: все слои должны точно совпадать по композиции с образом, иначе при наложении будет «двоиться».
2. Для каждого слоя отправьте общий блок **STYLE** и блок слоя. Формат кадра 9:16 (720×1280 или больше с тем же соотношением).
3. У слоёв `far`, `mid`, `fore` фон должен быть **однотонным розовым #FF00FF**: так он вырезается в прозрачность.
   Слой `sky` без прозрачности, фон не нужен.
4. Сохраните четыре файла под именами `sky`, `far`, `mid`, `fore` (png, jpg или webp) в одну папку и пришлите.
   Дальше работает `python3 scripts/prepare-layers.py ПАПКА --season winter`: она приводит всё к 720×1280,
   вырезает фон и кладёт файлы в `public/art`.

## STYLE (в начало каждого промта)

```
Dark fantasy concept art, painterly and cinematic. A floating city of the immortals above a sea of clouds:
black basalt and obsidian architecture covered in fine glowing cyan runic circuitry, gold lightning beam
shooting from the central spire into a stormy teal-black sky. Palette: deep teal, black, cyan glow, warm gold.
Keep the exact composition, perspective, lighting and level of detail of the reference image.
No text, no logos, no UI, no characters in the foreground, no borders or frames.
```

## Слои

### sky (непрозрачный)

```
Use the reference image. Keep ONLY the sky: stormy teal-black clouds, the golden lightning beam and its web of
golden lightning at the top, the glowing mist. REMOVE all buildings, towers, islands, statues, the ring and the
plaza floor. The lower half continues as a dense sea of luminous clouds all the way to the bottom edge.
Same framing and colors as the reference. 9:16.
```

### far (прозрачный, фон #FF00FF)

```
Use the reference image. Keep ONLY the distant floating towers and rocky islands in the middle distance on the left and
right of the central spire, the far-left ruined arch building, and the big ring in the upper right. REMOVE the sky,
clouds, the central spire, the two large statues, the plaza floor. Everything else is a flat solid pure magenta
#FF00FF background with no gradient, no glow, no shadow on it. Same framing and positions as the reference. 9:16.
```

### mid (прозрачный, фон #FF00FF)

```
Use the reference image. Keep ONLY the central tall spire on its floating island with the glowing cyan orb, and the
two large seated armored colossus statues on their floating rock bases at the left and right edges. REMOVE the sky,
clouds, small distant towers, the ring, the plaza floor. Everything else is a flat solid pure magenta #FF00FF
background with no gradient, no glow, no shadow on it. The bottoms of the floating rocks end cleanly.
Same framing and positions as the reference. 9:16.
```

### fore (прозрачный, фон #FF00FF)

```
Use the reference image. Keep ONLY the circular runic plaza floor from the horizon line down to the bottom edge,
with the cyan glowing rings and the broken stone blocks in the lower corners. REMOVE the sky, clouds, towers,
statues, the central spire. Everything above the plaza horizon is a flat solid pure magenta #FF00FF background
with no gradient. The far edge of the plaza floor is a clean, slightly soft rim. Same framing and positions
as the reference. 9:16.
```

## Сезоны

Игра сама выбирает набор по дате: зима с декабря по февраль, весна март–май, лето июнь–август,
осень сентябрь–ноябрь. Файлы сезона называются так:
`home_layer_sky_winter.webp`, `home_layer_far_winter.webp` и так далее. Если файла сезона нет,
берётся общий (`home_layer_far.webp`), а если нет и его, слой пропускается.
Поэтому можно присылать только то, что готово: например, сначала зиму.

Чтобы сделать сезонный набор, добавьте к каждому промту слоя строку сезона из списка ниже.
Лучше всего брать те же четыре слоя за основу (загрузить как образ) и просить изменить сезон, а не рисовать заново.

**winter** (зима, сейчас):
```
Season: winter. A light dusting of fresh snow on ledges, rooftops, statue shoulders and the plaza edges, thin frost
and small icicles under the floating rocks, pale blue-white cold light mixed into the gold glow, soft cold mist.
Keep it subtle: a little snow, not a blizzard; the cyan runes still glow clearly through the frost.
```

**spring** (весна):
```
Season: spring. Fresh pale-green moss and creeping vines on the stone, tiny glowing blossoms, thin morning mist,
light drizzle sheen on surfaces, softer lighter sky with gaps of clearer teal. Subtle, the mood stays dark and mystic.
```

**summer** (лето):
```
Season: summer. Warmer and brighter golden light, deeper blue-teal sky with towering luminous cloud banks, a little
dry golden-green growth on ruins, stronger glow of the runes. Subtle, the mood stays dark and mystic.
```

**autumn** (осень):
```
Season: autumn. Amber, copper and rust tints in the light and on the vegetation, drifting dry leaves caught in the
mist, heavier low clouds, a slightly dimmer sky. Subtle, the mood stays dark and mystic.
```

## Проверка у себя

Сезон можно посмотреть без ожидания: откройте игру с `?season=winter` в адресе (или `summer`, `spring`, `autumn`),
либо выберите сезон в настройках у админа («Сезон на главной»). Снег падает зимой автоматически, `?snow=on` включает его всегда.

## Небо под время суток (необязательно)

Движок сам тонирует слои под рассвет, закат и ночь (см. `HomeScene.GRADE`), включая передний план.
Если хочется красивее, можно добавить свои картинки неба: `home_layer_sky_<сезон>_<фаза>.webp`,
фаза = dawn | day | sunset | night (например `home_layer_sky_winter_night.webp`, со звёздами).
Они плавно переливаются поверх базового неба. Нужны любые из четырёх, остальные берутся из базового.
Размер и композиция те же, что у `home_layer_sky`.
