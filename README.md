# WatchTogether — совместный просмотр YouTube

Комнаты с синхронным воспроизведением YouTube-видео, чатом и списком участников.
Вход без регистрации: гостевое имя + токен участника, владелец комнаты — отдельная роль.

## Стек

| Слой | Технологии |
| --- | --- |
| Frontend | React 19, TypeScript, Vite 7, Tailwind CSS 4, React Router 7, YouTube IFrame Player API, Vitest |
| Backend | Node.js 22, TypeScript, Express 5, PostgreSQL 16 (`pg`), WebSocket (`ws`), Zod |
| Инфраструктура | Docker Compose (PostgreSQL), GitHub Actions, Yarn 4 (Corepack) |

## Структура

```text
WatchTogether/
├── frontend/
│   └── src/
│       ├── api/          # REST-клиент и типы контрактов
│       ├── app/          # провайдеры, роутер, точка сборки
│       ├── components/   # UI (room, chat, participants, layout, ui)
│       ├── hooks/        # useRoomSession, useAutoScroll, useToast
│       ├── lib/          # env, storage, room, youtube, форматирование
│       ├── pages/        # HomePage, RoomPage, NotFoundPage
│       ├── player/       # адаптер YouTube IFrame API
│       └── realtime/     # сокет, sync-движок, протокол
├── backend/
│   ├── src/
│   │   ├── http/         # Express-приложение и REST-роуты
│   │   ├── services/     # комнаты, билеты, playback, сообщения
│   │   ├── realtime/     # WS-хаб, presence, конверт событий
│   │   ├── lib/          # токены, playback-математика, лимиты, YouTube
│   │   ├── config.ts     # переменные окружения
│   │   ├── db.ts         # пул pg и транзакции
│   │   ├── schemas.ts    # Zod-схемы запросов и событий
│   │   └── server.ts     # HTTP + WebSocket сервер
│   ├── migrations/       # SQL-миграции
│   ├── scripts/migrate.mjs
│   └── tests/            # Vitest
├── docs/                 # API.md, WEBSOCKET.md, DATABASE.md, ...
└── .github/workflows/ci.yml
```

## Быстрый старт

Нужны Node.js 22+, Yarn 4 (через Corepack) и Docker.

```powershell
corepack enable
.\dev.ps1
```

Скрипт `dev.ps1` создаёт `backend/.env` и `frontend/.env` из примеров, поднимает PostgreSQL
в Docker (по умолчанию на порту `5433`), ставит зависимости, применяет миграции и запускает оба
сервера. Остановка — `.\stop.ps1` (или Ctrl+C).

| Сервис | URL |
| --- | --- |
| Frontend | `http://localhost:5173` |
| Backend | `http://localhost:8000/api/v1` |
| Healthcheck | `http://localhost:8000/api/v1/health` |

### Запуск вручную

```bash
docker compose up -d db
cd backend && yarn install && yarn migrate && yarn dev
cd frontend && yarn install && yarn dev
```

## Переменные окружения

`backend/.env` (шаблон — `backend/.env.example`):

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `DATABASE_URL` | `postgres://postgres:postgres@localhost:5432/watchtogether` | Подключение к PostgreSQL |
| `PORT` | `8000` | HTTP/WS-порт |
| `CORS_ORIGINS` | `http://localhost:5173` | Разрешённые origins через запятую |
| `APP_SECRET_KEY` | dev-значение | Подпись WS-ticket |
| `WS_TICKET_TTL_SECONDS` | `60` | Время жизни WS-ticket |

`frontend/.env` (шаблон — `frontend/.env.example`):

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `VITE_API_URL` | `http://localhost:8000/api/v1` | База REST |
| `VITE_WS_URL` | выводится из API + `/ws` | База WebSocket |

## Команды

### Frontend

| Команда | Что делает |
| --- | --- |
| `yarn dev` | dev-сервер Vite |
| `yarn build` | `tsc -b` + production-сборка в `dist/` |
| `yarn preview` | предпросмотр сборки |
| `yarn lint` | ESLint |
| `yarn typecheck` | проверка типов |
| `yarn test` | Vitest (29 тестов) |
| `yarn format` | Prettier |

### Backend

| Команда | Что делает |
| --- | --- |
| `yarn dev` | `tsx watch src/server.ts` |
| `yarn build` | компиляция в `dist/` |
| `yarn start` | запуск собранного сервера |
| `yarn typecheck` | `tsc --noEmit` |
| `yarn test` | Vitest (37 unit-тестов; 1 интеграционный пропускается без `TEST_DATABASE_URL`) |
| `yarn migrate` | применить SQL-миграции из `migrations/` |

## CI

`.github/workflows/ci.yml` на каждый push в `main` и на каждый PR проверяет `frontend/`:
install → lint → typecheck → test → build. Backend-тесты запускаются локально командой
`yarn test` в `backend/`.

## Документация

- `AGENTS.md` — правила работы, зоны ответственности, контракты.
- `docs/README.md` — индекс документации и статус.
- `docs/API.md` — REST API.
- `docs/WEBSOCKET.md` — события WebSocket и синхронизация плеера.
- `docs/DATABASE.md` — схема БД.
- `docs/DEVELOPMENT.md`, `docs/TEAM_WORKFLOW.md` — окружение и процесс.
