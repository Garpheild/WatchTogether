# WatchTogether — совместный просмотр YouTube

Комнаты с синхронным воспроизведением YouTube-видео, чатом и списком участников.
Вход без регистрации: гостевое имя + токен участника, владелец комнаты — отдельная роль.

## Стек

- **frontend/** — React 19, TypeScript, Vite, Tailwind CSS 4, React Router 7, YouTube IFrame Player API, Vitest.
- **backend/** — ещё не реализован (контракты описаны в `docs/`).
- **docs/** — спецификации API, WebSocket-протокола, БД, тестирования.

## Структура

```text
WatchTogether/
├── frontend/
│   ├── src/
│   │   ├── api/          # REST-клиент и типы контрактов
│   │   ├── app/          # провайдеры, роутер, точка сборки
│   │   ├── components/   # UI (room, chat, participants, layout, ui)
│   │   ├── hooks/        # useRoomSession, useAutoScroll, useToast
│   │   ├── lib/          # env, storage, room, youtube, форматирование
│   │   ├── pages/        # HomePage, RoomPage, NotFoundPage
│   │   ├── player/       # адаптер YouTube IFrame API
│   │   └── realtime/     # сокет, sync-движок, протокол
│   ├── package.json
│   └── yarn.lock
├── backend/              # зарезервировано под сервер
├── docs/                 # API.md, WEBSOCKET.md, DATABASE.md, ...
└── .github/workflows/ci.yml
```

## Запуск frontend

```bash
cd frontend
yarn install
cp .env.example .env
yarn dev
```

Приложение поднимется на `http://localhost:5173`. Без бэкенда комнаты создаться не смогут:
запросы уходят на `VITE_API_URL` (`http://localhost:8000/api/v1`), WebSocket — на `VITE_WS_URL`.

### Переменные окружения

| Переменная    | Значение по умолчанию                 |
| ------------- | ------------------------------------- |
| `VITE_API_URL` | `http://localhost:8000/api/v1`        |
| `VITE_WS_URL`  | выводится из `VITE_API_URL` + `/ws`   |

## Команды frontend

| Команда             | Что делает                            |
| ------------------- | ------------------------------------- |
| `yarn dev`          | dev-сервер Vite                       |
| `yarn build`        | `tsc -b` + production-сборка в `dist/` |
| `yarn preview`      | предпросмотр собранной сборки         |
| `yarn lint`         | ESLint                                |
| `yarn typecheck`    | проверка типов                        |
| `yarn test`         | Vitest (29 тестов)                    |
| `yarn format`       | Prettier                              |

## CI

`.github/workflows/ci.yml` проверяет `frontend/` на каждый push в `main` и на каждый PR:
install → lint → typecheck → test → build. Job `backend` включается автоматически,
как только в `backend/` появится `pyproject.toml` (ruff, mypy, pytest).

## Документация

- `AGENTS.md` — правила работы, зоны ответственности, контракты.
- `docs/API.md` — REST API.
- `docs/WEBSOCKET.md` — события WebSocket и синхронизация плеера.
- `docs/DATABASE.md` — схема БД.
- `docs/DEVELOPMENT.md`, `docs/TEAM_WORKFLOW.md` — процесс и окружение.
