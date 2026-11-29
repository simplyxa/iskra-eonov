# Искра Эонов

Текстовая браузерная RPG в стиле Skyforge.

## Структура

```
iskra-eonov/
├── frontend/          ← игра (открывать index.html)
├── backend/           ← API для сохранений (Fly.io + Neon)
└── README.md
```

## Как играть сейчас

1. Открой `frontend/index.html` в браузере  
   или скачай готовый одиночный файл и открой его в Safari.

Пока сохранения работают через `localStorage` в браузере.

## Backend (Fly.io + Neon)

### Что уже есть

- Express API
- Сохранение / загрузка персонажа в Postgres (Neon)
- Dockerfile и `fly.toml` для деплоя

### Что нужно сделать тебе

#### 1. Neon (база данных)

1. Зайди на [neon.tech](https://neon.tech)
2. Создай проект (или используй существующий)
3. Скопируй **Connection string** (он выглядит как `postgresql://...`)

#### 2. Fly.io

1. Установи [flyctl](https://fly.io/docs/hands-on/install-flyctl/)
2. Войди: `fly auth login`
3. В папке `backend/`:
   ```bash
   fly launch
   ```
   (можно использовать уже готовый `fly.toml`)
4. Добавь секрет с базой:
   ```bash
   fly secrets set DATABASE_URL="postgresql://..."
   ```
5. Задеплой:
   ```bash
   fly deploy
   ```

После деплоя API будет доступен по адресу вида `https://iskra-eonov.fly.dev`

### API

| Метод | Путь | Описание |
|-------|------|----------|
| GET | `/` | Статус |
| GET | `/health` | Проверка |
| POST | `/api/save` | Сохранить персонажа |
| GET | `/api/load/:playerId` | Загрузить персонажа |

## Дальше

- Подключить фронтенд к API (облачные сохранения)
- Авторизация (простая по коду / позже аккаунты)
- Больше контента (локации, квесты, враги)

---

Репозиторий: https://github.com/simplyxa/iskra-eonov
