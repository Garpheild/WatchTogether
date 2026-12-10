# Структура проекта

Документ фиксирует фактическую структуру репозитория, назначение директорий и зоны
ответственности. Структура рассчитана на параллельную работу трёх разработчиков: пересечения
файлов сведены к минимуму, а общие контракты вынесены в отдельный список (раздел 5).

## 1. Верхний уровень

```text
WatchTogether/
├── .github/
│   └── workflows/
│       └── ci.yml                 # CI: frontend lint/typecheck/test/build
├── backend/                       # Node.js + Express + pg + ws (разработчики №2 и №3)
├── frontend/                      # React + TypeScript + Tailwind (разработчики №1 и №3)
├── docs/                          # документация; общая зона
├── .editorconfig
├── .env.example                   # пример VITE_API_URL / VITE_WS_URL
├── .gitignore
├── .nvmrc                         # Node 22
├── .prettierrc.json
├── .prettierignore
├── AGENTS.md                      # общие правила для AI-агентов
├── README.md                      # краткое описание и быстрый старт
├── docker-compose.yml             # только PostgreSQL 16
├── dev.cmd / dev.ps1              # поднять окружение одной командой
└── stop.cmd / stop.ps1            # остановить окружение
```

`docs/` — единственный источник истины по контрактам. Каталогов `infra/`, `backend/Dockerfile`,
`frontend/Dockerfile` и полноценного docker-compose для всех сервисов в репозитории нет:
`docker-compose.yml` поднимает только базу, приложение запускается локально.

## 2. Backend

```text
backend/
├── AGENTS.md                          # правила для AI-агента в backend/
├── .env / .env.example                # DATABASE_URL, PORT, CORS, APP_SECRET_KEY
├── package.json                       # зависимости и скрипты (dev/build/test/migrate)
├── tsconfig.json / tsconfig.build.json
├── vitest.config.ts
├── migrations/
│   └── 001_initial_schema.sql         # rooms, participants, playback_states, messages
├── scripts/
│   └── migrate.mjs                    # применение SQL-миграций + schema_migrations
├── tests/
│   ├── integration.test.ts            # REST end-to-end, skip без TEST_DATABASE_URL
│   ├── playback.test.ts               # математика позиции и команд
│   ├── rateLimit.test.ts              # fixed window, token bucket, interval
│   ├── schema.test.ts                 # Zod-схемы
│   ├── tokens.test.ts                 # access-токены и WS-ticket
│   └── youtube.test.ts                # парсер YouTube-ссылок
└── src/
    ├── config.ts                      # env + константы (лимиты, TTL, таймауты)
    ├── db.ts                          # pool pg, withTransaction, closePool
    ├── schemas.ts                     # Zod: REST-запросы и WS-payload
    ├── server.ts                      # HTTP-сервер, upgrade → WS, graceful shutdown
    ├── http/
    │   ├── app.ts                     # Express, CORS, JSON-лимит, error handler
    │   └── routes.ts                  # все REST-эндпоинты /api/v1
    ├── services/
    │   ├── roomService.ts             # комнаты, участники, DTO, авторизация, leave/close
    │   ├── ticketService.ts           # выпуск и одноразовое потребление WS-ticket
    │   ├── playbackService.ts         # команды playback, смена видео
    │   └── messageService.ts          # сохранение сообщений чата
    ├── lib/
    │   ├── errors.ts                  # ApiError и единый error envelope
    │   ├── playback.ts                # чистая математика позиции и команд
    │   ├── rateLimit.ts               # FixedWindowRateLimiter, TokenBucket, IntervalLimiter
    │   ├── time.ts                    # ISO-хелпер
    │   ├── tokens.ts                  # wt_-токены, SHA-256, HMAC WS-ticket
    │   └── youtube.ts                 # parseYouTubeVideoId, canonicalVideoUrl
    └── realtime/
        ├── hub.ts                     # RealtimeHub: attach, broadcast, события, лимиты
        ├── presence.ts                # соединения, online/offline, закрытие
        └── protocol.ts                # ServerEnvelope, WS_CLOSE, errorPayload
```

### Правила backend

- Роуты — только в `src/http/routes.ts`; бизнес-логика — в `src/services/*`.
- SQL — только через параметризованные запросы `pg` (`$1`, `$2`), без конкатенации строк.
- Все входные данные (REST body/query и WS payload) валидируются Zod-схемами из `src/schemas.ts`.
- Конфигурация и лимиты — в `src/config.ts`; magic numbers в обработчиках не дублируются.
- Время для playback-математики передаётся аргументом `now: Date` — это делает тесты
  детерминированными без `sleep`.
- Ошибки домена — `ApiError` с `status`, `code`, `details`; HTTP и WS отдают единый конверт.
- WS-handler не содержит SQL: вызывает сервис, затем `hub.broadcast`.
- Новые WS-события добавляются в `hub.ts` и `src/schemas.ts`, контракт — в `docs/WEBSOCKET.md`.

## 3. Frontend

```text
frontend/
├── AGENTS.md                          # правила для AI-агента в frontend/
├── .env / .env.example                # VITE_API_URL, VITE_WS_URL
├── index.html
├── package.json
├── tsconfig.json / tsconfig.app.json / tsconfig.node.json
├── vite.config.ts                     # alias @/, proxy /api → :8000, Vitest
├── eslint.config.js
├── public/
└── src/
    ├── main.tsx
    ├── vite-env.d.ts
    ├── app/
    │   ├── App.tsx
    │   ├── router.tsx                 # /, /r/:roomCode, *
    │   └── providers.tsx              # RoomSessionProvider, ToastProvider
    ├── pages/
    │   ├── HomePage.tsx               # создать комнату / войти по коду
    │   ├── RoomPage.tsx               # gate входа + комната
    │   └── NotFoundPage.tsx
    ├── components/
    │   ├── ui/                        # Button, Input, Dialog, Spinner, Badge, Icon
    │   ├── layout/                    # AppShell, Header, Footer
    │   ├── room/                      # RoomHeader, VideoStage, JoinRoomForm,
    │   │                              # ConnectionBanner, RoomClosedNotice, OwnerControls
    │   ├── chat/                      # ChatPanel, MessageList, MessageItem, MessageInput
    │   └── participants/              # ParticipantsPanel, ParticipantItem
    ├── hooks/
    │   ├── useRoomSession.ts          # REST-сессия: join/get/leave/close
    │   ├── useAutoScroll.ts
    │   └── useToast.tsx
    ├── api/
    │   ├── client.ts                  # fetch + error envelope + Bearer
    │   ├── rooms.ts                   # типизированные вызовы REST
    │   └── types.ts                   # DTO REST (snake_case, зеркало backend)
    ├── realtime/                      # зона разработчика №3
    │   ├── protocol.ts                # типы WS-событий (snake_case)
    │   ├── socket.ts                  # connect, ticket, backoff, heartbeat
    │   ├── useRoomRealtime.ts         # публичный хук комнаты
    │   ├── syncEngine.ts              # drift correction, revision
    │   └── __tests__/
    │       ├── socket.test.ts
    │       └── syncEngine.test.ts
    ├── player/                        # зона разработчика №1
    │   ├── YouTubePlayer.tsx          # компонент-обёртка IFrame API
    │   ├── YouTubePlayerAdapter.ts    # реализация PlayerAdapter
    │   ├── youtube-iframe.d.ts
    │   └── types.ts                   # PlayerAdapter, PlayerStatus
    ├── lib/
    │   ├── clipboard.ts
    │   ├── cn.ts
    │   ├── env.ts                     # API_BASE_URL, WS_BASE_URL, invite URL
    │   ├── errors.ts
    │   ├── format.ts
    │   ├── room.ts / room.test.ts     # нормализация кода комнаты
    │   ├── storage.ts                 # токен и имя в localStorage
    │   └── youtube.ts / youtube.test.ts
    ├── test/
    │   └── setup.ts                   # Vitest setup (jest-dom, mocks)
    └── styles/
        └── index.css                  # Tailwind + базовые стили
```

Тесты лежат рядом с исходником (`*.test.ts`). E2E-тесты в MVP не реализованы.

### Правила frontend

- DTO в `api/types.ts` и `realtime/protocol.ts` повторяют серверные имена **без переименования**
  (`room_code`, `position_seconds`). Внутренние функции могут быть на camelCase, но поля протокола —
  нет.
- Страницы не вызывают `fetch` и `WebSocket` напрямую: только через `api/` и `realtime/`.
- Компоненты не знают о структуре сокета. Всё, что нужно UI, отдаёт `useRoomRealtime`.
- `YouTubePlayerAdapter` — единственное место работы с IFrame API. Синхронизация не вызывает
  методы игрока напрямую.
- Любой программный вызов плеера оборачивается флагом `isApplyingRemote`, чтобы события плеера не
  отправлялись обратно на сервер (защита от петель).
- Секреты и токены не логируются и не попадают в URL (в URL допустим только одноразовый WS-ticket).

## 4. Инфраструктура

```text
docker-compose.yml                     # db (postgres:16-alpine) + volume + healthcheck
dev.cmd / dev.ps1                      # .env, db, install, migrate, backend + frontend
stop.cmd / stop.ps1                    # остановка окружения
.github/workflows/ci.yml               # frontend: install/lint/typecheck/test/build
```

- `db`: volume `watchtogether_pgdata`, healthcheck `pg_isready`.
- `dev.ps1`: по умолчанию публикует PostgreSQL на `5433`, чтобы не конфликтовать с локальной БД.
- Backend и frontend запускаются локально; Docker-образов приложения нет.

## 5. Общие файлы и контракты

Эти файлы меняются только по процедуре согласования из
[TEAM_WORKFLOW.md](./TEAM_WORKFLOW.md#5-изменение-общих-контрактов):

| Файл | Владелец | Кто обязан одобрить изменение |
| --- | --- | --- |
| `docs/API.md` | Backend | Frontend + Realtime |
| `docs/WEBSOCKET.md` | Realtime | Frontend + Backend |
| `docs/DATABASE.md` | Backend | Realtime |
| `docs/ARCHITECTURE.md` | все | хотя бы один другой участник |
| `docs/PROJECT_STRUCTURE.md` | все | хотя бы один другой участник |
| `backend/src/schemas.ts` (REST + WS payload) | Backend | Realtime |
| `backend/src/services/roomService.ts` (DTO) | Backend | Realtime |
| `backend/src/realtime/protocol.ts` | Realtime | Backend |
| `backend/src/lib/tokens.ts` | Backend | Realtime |
| `backend/src/config.ts` | Backend | все (общие лимиты) |
| `backend/tests/integration.test.ts` | Backend | Realtime |
| `frontend/src/api/types.ts` | Frontend | Backend |
| `frontend/src/realtime/protocol.ts` | Realtime | Frontend |
| `frontend/src/player/types.ts` (`PlayerAdapter`) | Frontend | Realtime |
| `docker-compose.yml`, `.github/workflows/**` | Backend | любой участник |
| `AGENTS.md`, `backend/AGENTS.md`, `frontend/AGENTS.md` | все | хотя бы один другой участник |

## 6. Кому что принадлежит

| Разработчик | Директории и файлы |
| --- | --- |
| **№1 Frontend** | `frontend/src/app`, `pages`, `components`, `hooks`, `api`, `lib`, `styles`, `player`; `frontend/index.html`, `package.json`, `vite.config.ts`, `tsconfig*.json`, `eslint.config.js`, `frontend/public`; UI-тесты `*.test.ts(x)` |
| **№2 Backend** | `backend/src/http`, `services`, `lib`, `config.ts`, `db.ts`, `schemas.ts`, `server.ts` (кроме realtime), `migrations/**`, `scripts/migrate.mjs`, `package.json`, `tsconfig*.json`; `backend/tests/{integration,playback,rateLimit,schema,tokens,youtube}.test.ts`; `docker-compose.yml`, `.github/workflows/**` |
| **№3 Realtime** | `backend/src/realtime/**`; `backend/tests/playback.test.ts` (совместно с №2); `frontend/src/realtime/**`; `frontend/src/realtime/__tests__/**` |

Общие для всех: `docs/**`, корневые конфиги (`.editorconfig`, `.gitignore`, `.env.example`),
`AGENTS.md` в своих зонах.

## 7. Правила размещения нового кода

| Что добавляется | Куда |
| --- | --- |
| Новый REST endpoint | `backend/src/http/routes.ts` + метод в сервисе; контракт — в `docs/API.md` |
| Новое WS-событие | `backend/src/schemas.ts` + `case` в `realtime/hub.ts`, контракт — в `docs/WEBSOCKET.md`; тип на клиенте — `frontend/src/realtime/protocol.ts` |
| Новая таблица/колонка | SQL-файл в `backend/migrations/` → `docs/DATABASE.md` |
| Новая бизнес-операция | `backend/src/services/`; если затрагивает 2+ сервиса — вызывать их из сервиса/роута в одной транзакции |
| Новый UI-экран | `frontend/src/pages` + маршрут в `app/router.tsx`; переиспользуемые части — `components/` |
| Новый хук синхронизации | `frontend/src/realtime/` |
| Работа с YouTube IFrame API | только `frontend/src/player/` |
| Общая настройка/лимит | `backend/src/config.ts` + `docs/DEVELOPMENT.md` |

## 8. Соглашения об именовании

- Backend: файлы модулей — `camelCase.ts`, функции — `camelCase`, классы — `PascalCase`.
- Frontend: компоненты и хуки — `PascalCase`/`useCamelCase`, файлы компонентов — `PascalCase.tsx`.
- REST и WS: JSON-поля — `snake_case`; события WS — `домен.действие` (`playback.state`,
  `chat.send`); коды ошибок — `snake_case`.
- Ветки Git: `feature/<zone>-<short-name>`, где `zone` ∈ `frontend`, `backend`, `websocket`,
  `docs`; для исправлений — `fix/<short-name>`.
- Таблицы БД — множественное число (`rooms`, `participants`, `messages`, `playback_states`),
  колонки — `snake_case`.
- Миграции: `NNN_short_description.sql`; имя файла не переименовывается после merge.
