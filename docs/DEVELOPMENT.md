# Разработка и запуск

Документ описывает локальное окружение, запуск сервисов, миграции и проверки. Все команды
выполняются из корня репозитория, если не указано иное.

## 1. Требования к окружению

| Инструмент | Версия | Проверка |
| --- | --- | --- |
| Node.js | 22 LTS (см. `.nvmrc`) | `node --version` |
| Yarn | 4 (Corepack) | `corepack enable && yarn --version` |
| Docker + Docker Compose | актуальные | `docker compose version` |
| Git | 2.40+ | `git --version` |

Зависимости ставятся `yarn install`; backend целиком на Node.js/TypeScript.

## 2. Порты

| Сервис | Порт | URL |
| --- | --- | --- |
| Frontend (Vite dev) | 5173 | `http://localhost:5173` |
| Backend (Express + ws) | 8000 | `http://localhost:8000`, WS `ws://localhost:8000` |
| PostgreSQL | 5433 (по умолчанию в `dev.ps1`) | `localhost:5433` |

`dev.ps1` публикует контейнер на `5433`, потому что `5432` часто занят локальной установкой
PostgreSQL. Порт можно переопределить: `.\dev.ps1 -DbPort 5432` или переменной `POSTGRES_PORT`
для `docker compose`.

## 3. Переменные окружения

Секреты не коммитятся. Шаблоны — `backend/.env.example` и `frontend/.env.example`; локальные
файлы `.env` создаются скриптом `dev.ps1` и находятся в `.gitignore`.

### Backend (`backend/.env`)

| Переменная | Пример | Обяз. | Назначение |
| --- | --- | --- | --- |
| `DATABASE_URL` | `postgres://postgres:postgres@localhost:5433/watchtogether` | да | Подключение к PostgreSQL |
| `PORT` | `8000` | нет | HTTP/WS-порт (по умолчанию 8000) |
| `CORS_ORIGINS` | `http://localhost:5173` | нет | Разрешённые origins через запятую |
| `CORS_ORIGIN` | `http://localhost:5173` | нет | Устаревший алиас, если `CORS_ORIGINS` не задан |
| `APP_SECRET_KEY` | `change-me-to-a-long-random-string` | да для прода | HMAC-ключ для WS-ticket |
| `WS_TICKET_TTL_SECONDS` | `60` | нет | Время жизни WS-ticket |

Остальные параметры (лимиты, размеры тела, grace-период, heartbeat) заданы константами в
`backend/src/config.ts` и не читаются из окружения. Лимиты описаны в
[SECURITY.md](./SECURITY.md#7-защита-от-злоупотреблений).

### Frontend (`frontend/.env`)

| Переменная | Пример | Назначение |
| --- | --- | --- |
| `VITE_API_URL` | `http://localhost:8000/api/v1` | База REST |
| `VITE_WS_URL` | `ws://localhost:8000/api/v1/ws` | База WebSocket (если не задана — выводится из API) |

В dev-режиме Vite проксирует `/api` (включая WebSocket) на `http://localhost:8000`
(`frontend/vite.config.ts`), поэтому относительный `VITE_API_URL=/api/v1` тоже работает.

## 4. PostgreSQL через Docker Compose

```bash
docker compose up -d db
docker compose ps
docker compose logs -f db
```

Сервис `db`:

- образ `postgres:16-alpine`;
- БД `watchtogether`, пользователь/пароль `postgres`;
- volume `watchtogether_pgdata`;
- healthcheck `pg_isready -U postgres -d watchtogether`.

`docker compose.yml` содержит только PostgreSQL. Backend и frontend запускаются локально
через `dev.ps1` или вручную — так работает hot reload.

Тестовая БД (нужна только для интеграционного теста backend):

```bash
docker compose exec db psql -U postgres -d watchtogether \
  -c 'CREATE DATABASE watchtogether_test;'
```

## 5. Backend

### Установка

```bash
cd backend
corepack enable
yarn install
cp .env.example .env      # один раз, затем проверить значения
```

Зависимости и скрипты — в `backend/package.json`. Основные пакеты: `express`, `pg`, `ws`, `zod`,
`dotenv`; dev: `typescript`, `tsx`, `vitest`.

### Запуск

```bash
cd backend
yarn migrate              # применить SQL-миграции
yarn dev                  # tsx watch src/server.ts
```

- сервер слушает `PORT` (по умолчанию 8000);
- healthcheck: `GET http://localhost:8000/api/v1/health`;
- backend запускается одним процессом: presence, grace-таймеры и rate limit живут в памяти;
- для продакшена: `yarn build && yarn start`.

### Миграции

Миграции — обычные SQL-файлы в `backend/migrations/`, применяются скриптом
`backend/scripts/migrate.mjs`:

```bash
cd backend
yarn migrate
```

Как это работает:

- скрипт создаёт служебную таблицу `schema_migrations`;
- берёт `migrations/*.sql` в лексикографическом порядке;
- уже применённые файлы пропускает;
- каждый файл выполняет в транзакции `BEGIN/COMMIT`, при ошибке — `ROLLBACK`;
- параллельные запуски сериализуются через `pg_advisory_lock`.

Правила:

- одна миграция — одно логическое изменение;
- файл после merge не переименовывается;
- отката (`down`) в текущем механизме нет: изменения схемы должны быть совместимыми;
- миграции пишет Backend-разработчик (см. [TEAM_WORKFLOW.md](./TEAM_WORKFLOW.md)).

### Тесты

```bash
cd backend
yarn test                 # Vitest, 37 unit-тестов; интеграционный пропускается без TEST_DATABASE_URL
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5433/watchtogether_test yarn test
yarn typecheck
```

Интеграционный тест (`tests/integration.test.ts`) запускается только при заданном
`TEST_DATABASE_URL` и требует применённых миграций в тестовой БД. Остальные тесты не ходят в
сеть и не требуют Docker.

### Проверки

```bash
cd backend
yarn typecheck
yarn test
```

Отдельного линтера/форматтера в backend нет: стиль поддерживается вручную.

## 6. Frontend

### Установка и запуск

```bash
cd frontend
corepack enable
yarn install
yarn dev
```

Vite поднимает `http://localhost:5173`. Если backend на 8000, CORS уже разрешает этот origin.

### Скрипты `package.json`

| Команда | Что делает |
| --- | --- |
| `yarn dev` | Vite dev server |
| `yarn build` | `tsc -b && vite build` |
| `yarn preview` | Просмотр production-сборки |
| `yarn lint` | ESLint |
| `yarn lint:fix` | ESLint с автоисправлением |
| `yarn typecheck` | `tsc -b` |
| `yarn test` | Vitest (29 тестов) |
| `yarn test:watch` | Vitest watch |
| `yarn format` | Prettier |

### Стиль

- Prettier из корневого `.prettierrc.json` (single quotes, 100 символов, LF);
- ESLint — `frontend/eslint.config.js`, правила React Hooks и TypeScript;
- запрещены `any` без обоснования и `@ts-ignore` без комментария;
- импорты через alias `@/` (настраивается в `vite.config.ts` и `tsconfig`).

## 7. Полный чек перед PR

```bash
# frontend
cd frontend && yarn lint && yarn typecheck && yarn test && yarn build

# backend
cd backend && yarn typecheck && yarn test
```

CI выполняет проверки frontend (см. раздел 9). Backend-тесты до добавления job в CI нужно
запускать локально. Локально допустимо прогнать только затронутую часть, но перед merge — всё.

## 8. Типичные проблемы

| Симптом | Причина | Решение |
| --- | --- | --- |
| `connection refused` к PostgreSQL | контейнер не запущен | `docker compose up -d db` |
| `password authentication failed` | неверный `DATABASE_URL` | сверить с compose и портом `5433` |
| `502`/CORS в браузере | backend не на 8000 или origin не в `CORS_ORIGINS` | проверить порт и env |
| WebSocket `403` | ticket истёк/использован, неверный `Origin` | получить новый ticket, проверить `CORS_ORIGINS` |
| `NotAllowedError` при play | autoplay заблокирован браузером | оверлей «Нажмите, чтобы синхронизироваться»; это штатное поведение |
| `relation "rooms" does not exist` | не применены миграции | `cd backend && yarn migrate` |
| Интеграционный тест skipped | не задан `TEST_DATABASE_URL` | создать `watchtogether_test`, применить миграции, задать переменную |
| Порт занят | запущен другой процесс | сменить `PORT`/порт Vite или остановить процесс |
| Дрейф видео | буферизация/реклама YouTube | watchdog клиента; проверить `revision` |

## 9. CI и Docker-сборка

`.github/workflows/ci.yml`:

```text
frontend job: yarn install --immutable → yarn lint → yarn typecheck → yarn test → yarn build
```

Job запускается на push в `main` и на pull request. Backend-job пока не настроен; это известная
задача процесса (см. [TEAM_WORKFLOW.md](./TEAM_WORKFLOW.md)).

Docker-образов для backend и frontend в репозитории нет: `docker compose.yml` поднимает только
PostgreSQL. Для продакшена backend собирается `yarn build`, frontend — `yarn build` и раздаётся
любым статическим сервером; WebSocket-прокси должен передавать заголовки `Upgrade` и `Connection`.
