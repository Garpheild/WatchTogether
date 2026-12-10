# Архитектура WatchTogether

## 1. Цели и границы MVP

**Входит в MVP**

- одна комната = одно YouTube-видео = до 10 участников;
- доступ по ссылке и имени, без аккаунтов;
- синхронизация `play` / `pause` / `seek`, устойчивая к сетевым задержкам;
- выдача актуального состояния при входе и переподключении;
- чат с историей и список участников;
- права: `owner` меняет видео и закрывает комнату, все управляют воспроизведением.

**Не входит в MVP**

- регистрация, OAuth, профили, друзья;
- пароли на комнату, приватные комнаты, модерация и бан;
- очередь видео, плейлисты, поиск по YouTube;
- голосовой/видеочат, реакции, файлы;
- горизонтальное масштабирование backend и несколько инстансов;
- мобильные приложения.

## 2. Ключевые архитектурные решения

| ID | Решение | Причина |
| --- | --- | --- |
| ADR-01 | **Модульный монолит** в одном backend-процессе (Express 5 + `ws`) | Три разработчика, малый домен, WebSocket-состояние в памяти. Микросервисы дали бы сетевые границы без пользы. |
| ADR-02 | **Backend — Single Source of Truth** для состояния воспроизведения | Только сервер решает, какая позиция и какое состояние являются актуальными; клиенты не спорят между собой. |
| ADR-03 | **Событийная синхронизация вместо периодического broadcast** | Сервер отправляет состояние только при изменении, по запросу и при входе. Дрейф исправляет клиент по timestamp. Нет трафика «каждую секунду». |
| ADR-04 | **Доступ по токенам без аккаунтов**; владелец — `participants.role = 'owner'` | Не нужна отдельная сущность пользователя и отдельный токен владельца. |
| ADR-05 | **REST — жизненный цикл, WebSocket — live-операции** | Создание/вход/история/закрытие — HTTP. Playback, чат, presence, смена видео — WS. Одна мутация = один канал. |
| ADR-06 | **PostgreSQL — durable-данные, память — presence и лимиты** | Комнаты, участники, сообщения и снапшот playback переживают рестарт; подключения и rate limit — эфемерны. |
| ADR-07 | **Отдельная таблица `playback_states` (1:1 с `rooms`)** | Модуль `playback` владеет своими данными, `rooms` — жизненным циклом. Нет общих колонок у двух модулей. |
| ADR-08 | **Один процесс backend в MVP** | Presence, grace-таймеры и rate limit живут в памяти. Путь масштабирования описан, но не реализуется. |

## 3. Контекст системы

```mermaid
flowchart LR
    subgraph Browser["Браузер участника"]
        UI["React UI<br/>страницы, чат, участники"]
        Player["YouTube IFrame Player"]
        RT["Realtime client<br/>socket + sync engine"]
    end

    subgraph Backend["Node.js + Express + ws, один процесс"]
        REST["REST API<br/>/api/v1"]
        WSEP["WebSocket endpoint<br/>/api/v1/ws/rooms/{room_code}"]
        DOM["Доменные модули<br/>rooms · participants · chat · playback"]
        MGR["RealtimeHub<br/>presence и broadcast"]
    end

    DB[("PostgreSQL 16")]
    YT["YouTube"]

    UI -->|"HTTP + Bearer token"| REST
    RT -->|"WSS + одноразовый ticket"| WSEP
    UI --> Player
    Player -->|"видеопоток"| YT
    RT -->|"play / pause / seek / chat"| WSEP
    REST --> DOM
    WSEP --> DOM
    WSEP --> MGR
    DOM --> DB
    MGR -.->|"события комнаты"| WSEP
```

Backend не проксирует видео: плеер каждого участника сам получает поток с YouTube. Backend
хранит метаданные (`video_id`), позицию и состояние, а также рассылает события комнаты.

## 4. Компоненты backend

| Компонент | Ответственность |
| --- | --- |
| `src/http/app.ts` | Express-приложение: CORS, JSON-лимит, единый error handler, 404 |
| `src/http/routes.ts` | Тонкие REST-роутеры `/api/v1`, авторизация через сервисы, вызовы `RealtimeHub` для `leave`/`close` |
| `src/config.ts` | Переменные окружения и константы (лимиты, TTL, таймауты) |
| `src/db.ts` | Пул `pg`, `withTransaction`, `closePool` |
| `src/schemas.ts` | Zod-схемы REST-запросов и WS-payload |
| `src/services/roomService.ts` | Жизненный цикл комнаты и участников: создание, чтение, join, leave, close, DTO, авторизация |
| `src/services/ticketService.ts` | Выпуск и одноразовое потребление WS-ticket |
| `src/services/playbackService.ts` | Состояние воспроизведения, команды, смена видео, `revision` |
| `src/services/messageService.ts` | Валидация и сохранение сообщений, выдача истории |
| `src/lib/*` | Токены (`tokens.ts`), математика playback (`playback.ts`), rate limit, ошибки (`errors.ts`), YouTube (`youtube.ts`), время |
| `src/realtime/hub.ts` | `RealtimeHub`: attach, маршрутизация событий, broadcast, rate limit, закрытие |
| `src/realtime/presence.ts` | Соединения, online/offline, grace-таймеры |
| `src/realtime/protocol.ts` | `ServerEnvelope`, `WS_CLOSE`, `errorPayload` |
| `src/server.ts` | HTTP-сервер, WS-upgrade, graceful shutdown |

**События, инициированные REST.** Закрытие комнаты (`DELETE`) и выход (`leave`) меняют БД в
HTTP-запросе, но обязаны разослать `room.closed` / `participant.left`. Роут после успешного
сервиса явно вызывает `hub.leaveParticipant(...)` / `hub.closeRoom(...)` — сервисы не импортируют
`realtime`, чтобы не появлялось циклических зависимостей. `src/http/routes.ts` — единственное
место, которое знает и о сервисах, и о `RealtimeHub`.

Frontend разделён на слои: `pages`/`components` (UI), `api` (REST-клиент), `realtime` (протокол,
сокет, sync engine), `player` (адаптер YouTube). Контракт между `player` и `realtime` —
интерфейс `PlayerAdapter`, он описан в [WEBSOCKET.md](./WEBSOCKET.md#11-клиентская-реализация).

## 5. Модули и зависимости

```mermaid
flowchart TD
    ROUTES["http/routes.ts<br/>REST-роутеры"]
    HUB["realtime/hub.ts<br/>RealtimeHub"]
    ROOM["services/roomService.ts"]
    TICKET["services/ticketService.ts"]
    PLAY["services/playbackService.ts"]
    MSG["services/messageService.ts"]
    LIB["lib/*<br/>tokens · playback · rateLimit · youtube · errors"]
    DB["db.ts<br/>pg pool"]

    ROUTES --> ROOM
    ROUTES --> TICKET
    ROUTES --> HUB
    HUB --> ROOM
    HUB --> PLAY
    HUB --> MSG
    ROOM --> LIB
    ROOM --> DB
    PLAY --> LIB
    PLAY --> DB
    MSG --> DB
    TICKET --> LIB
```

`http/routes.ts` — композиционный слой: разбирает запрос, вызывает сервисы и, где нужно, дёргает
`RealtimeHub`. Сервисы зависят от `db.ts` и `lib/*`, но не от `realtime` и не от Express.

**Правила, которые удерживают модульность**

1. Сервис не импортирует Express (`req`/`res`) и не знает о WebSocket. Он принимает доменные
   аргументы и возвращает DTO.
2. SQL живёт только в сервисах (и в `db.ts` для общих операций), всегда с параметрами `$1`, `$2`.
3. Zod-валидация — на границе: в роутах для REST, в `RealtimeHub` для WS. Сервисы получают уже
   провалидированные данные.
4. `RealtimeHub` не содержит SQL: валидирует событие, вызывает сервис, затем рассылает результат.
5. `http/routes.ts` не содержит бизнес-логики: только разбор запроса, вызов сервиса/`hub`, маппинг
   ошибок.
6. Никаких циклических импортов: `routes` → сервисы/`hub`; `hub` → сервисы; сервисы → `db`/`lib`.
7. Broadcast после commit: сервис сначала фиксирует транзакцию, затем роут или `hub` рассылает
   событие. При ошибке commit broadcast не выполняется.

Проверка правил — на code review. При желании команда может добавить линтер зависимостей в CI, но
это не требуется для MVP.

## 6. Потоки основных операций

### 6.1 Создание комнаты

```mermaid
sequenceDiagram
    autonumber
    participant U as Пользователь
    participant FE as Frontend
    participant API as REST API
    participant UC as createRoom
    participant DB as PostgreSQL

    U->>FE: Имя, ссылка на YouTube, название
    FE->>API: POST /api/v1/rooms
    API->>UC: execute(display_name, video_url, title)
    UC->>DB: BEGIN
    UC->>DB: INSERT rooms
    UC->>DB: INSERT participants (role = owner)
    UC->>DB: INSERT playback_states
    UC->>DB: COMMIT
    UC-->>API: room, owner, access_token
    API-->>FE: 201 {room, playback, participants, you, access_token}
    FE->>FE: сохранить access_token для room_code
    FE->>API: POST /api/v1/rooms/{room_code}/ws-ticket
    API-->>FE: {ticket, expires_at}
    FE->>API: WSS /api/v1/ws/rooms/{room_code}?ticket=...
```

### 6.2 Вход участника и первичная синхронизация

```mermaid
sequenceDiagram
    autonumber
    participant FE as Новый участник
    participant API as REST API
    participant DB as PostgreSQL
    participant WS as WebSocket endpoint
    participant MGR as RealtimeHub

    FE->>API: POST /api/v1/rooms/{room_code}/join {display_name}
    API->>DB: SELECT room FOR UPDATE
    API->>DB: COUNT активных участников, INSERT participant
    API-->>FE: 201 {room, playback, participants, you, access_token}
    FE->>API: POST /api/v1/rooms/{room_code}/ws-ticket
    API-->>FE: {ticket}
    FE->>WS: WSS connect ?ticket=...
    WS->>MGR: register(room_code, participant_id, socket)
    WS-->>FE: room.snapshot (room, playback, participants, messages, you)
    MGR-->>FE: participant.joined остальным
```

`room.snapshot` — единственное место, где клиент получает полный срез комнаты. Позиция в
снапшоте передаётся как «последняя известная позиция + момент её фиксации», актуальную позицию
клиент вычисляет сам (раздел 7).

### 6.3 Play / Pause / Seek

```mermaid
sequenceDiagram
    autonumber
    participant A as Клиент A
    participant WS as WebSocket endpoint
    participant P as playback service
    participant DB as playback_states
    participant B as Клиент B

    A->>WS: playback.command {action: seek, position_seconds: 120}
    WS->>P: applyPlaybackCommand(actor, command)
    P->>DB: SELECT ... FOR UPDATE
    P->>P: проверить video_id, позицию, tolerances
    P->>DB: UPDATE position, is_playing, revision + 1, updated_at = now()
    P->>DB: COMMIT
    P-->>WS: PlaybackState
    WS-->>A: playback.state {reason: command}
    WS-->>B: playback.state {reason: command}
    B->>B: применить позицию и состояние плеера
```

Команда отклоняется (`error`), если видео не задано, позиция вне диапазона `0..86400`, превышен
rate limit или для `play`/`pause` позиция клиента отличается от серверной больше чем на
`PLAYBACK_POSITION_TOLERANCE_SECONDS = 3`. Последнее защищает от клиента с устаревшим состоянием.
`seek` принимает любую валидную позицию.

### 6.4 Переподключение

1. Клиент замечает разрыв и показывает баннер «Переподключение».
2. Ждёт по экспоненте: 1 → 2 → 4 → 8 → 15 с (дальше 15 с + jitter).
3. На каждую попытку получает новый `ws-ticket` по HTTP (старый уже использован/истёк).
4. После успешного connect получает `room.snapshot` и полностью применяет его.
5. Если сервер ответил `4409` (комната закрыта) или `4401`/`4403`, клиент прекращает попытки и
   показывает соответствующее состояние.

Сервер не хранит сессию WebSocket: авторизация происходит на handshake, состояние комнаты
переживает разрыв. Presence при разрыве не удаляется сразу — действует grace-период 15 секунд
(см. [WEBSOCKET.md](./WEBSOCKET.md#8-presence-и-отключение-участников)).

### 6.5 Чат

`chat.send` → проверка длины и rate limit → сохранение в `messages` → `chat.message` всем
участникам комнаты, включая отправителя. Отправитель сопоставляет `client_message_id` и заменяет
оптимистичное сообщение серверным. История старше 50 сообщений подгружается через
`GET /rooms/{room_code}/messages`.

### 6.6 Смена видео и закрытие комнаты

- **Смена видео:** `video.change` (только `owner`) → валидация YouTube-ссылки → `video_id`
  обновляется, `is_playing = false`, `position_seconds = 0`, `revision + 1` → broadcast
  `playback.state` с `reason = "video_change"`. Клиенты перезагружают плеер в паузе.
- **Закрытие:** `DELETE /api/v1/rooms/{room_code}` (только `owner`) → `status = closed`,
  `closed_at = now()` → роут вызывает `hub.closeRoom(...)`, рассылается `room.closed` → все сокеты
  закрываются кодом `4409`. Повторный `DELETE` идемпотентен и возвращает `204`; broadcast
  выполняется только при фактическом переходе в `closed`.

## 7. Синхронизация воспроизведения

Состояние хранится как «якорь», а не как поток обновлений:

```text
current_position(server_time) =
    is_playing ? position_seconds + (server_time − updated_at) : position_seconds
```

- `position_seconds` — позиция в момент `updated_at`;
- `updated_at` — серверное время фиксации состояния;
- `revision` — монотонный счётчик изменений комнаты;
- каждый `playback.state` содержит `server_time` отправки.

Клиент считает `elapsed = server_time − updated_at`, получает целевую позицию и применяет её.
Дальше плеер движется сам, а клиент раз в 5 секунд сравнивает фактическую позицию с ожидаемой
(якорь на монотонном `performance.now()`): расхождение > 1.5 c — `seek`, > 3 c два замера подряд
— `playback.sync.request`, но не чаще одного раза в 5 секунд. Периодического broadcast с сервера
нет.

Почему так:

- нет трафика «каждую секунду» на комнату;
- нет накопления сетевых задержек: сервер не пересчитывает позицию по каждому клиенту;
- буферизация и реклама YouTube лечатся локально, без «дёргания» всей комнаты;
- при потере пакета достаточно следующего события или `room.snapshot` после reconnect.

Детали формул, порогов и обработки `revision` — в [WEBSOCKET.md](./WEBSOCKET.md#7-алгоритм-синхронизации).

## 8. Хранение данных

| Данные | Где | Почему |
| --- | --- | --- |
| `rooms`, `participants`, `messages`, `playback_states` | PostgreSQL | Переживают рестарт, нужны для входа и истории |
| Открытые WebSocket-соединения | память (`RealtimeHub`) | Сокеты нельзя сериализовать |
| Онлайн-статус (`is_online`) | память, вычисляется | Производное от соединений |
| Grace-таймеры отключения | память | Эфемерны |
| Rate limit bucket'ы | память | Эфемерны, допускают сброс при рестарте |
| Использованные `jti` WS-ticket'ов | память (TTL) | Защита от повторного использования в пределах 60 с |
| Актуальная позиция видео | вычисляется | Не хранится, чтобы не плодить рассинхрон |

Схема БД — [DATABASE.md](./DATABASE.md).

## 9. Отказоустойчивость и ограничения

| Ситуация | Поведение |
| --- | --- |
| Разрыв сети у клиента | Реконнект с backoff, новый ticket, `room.snapshot` |
| Перезапуск backend | Клиенты переподключаются; комнаты, playback, сообщения сохранены; presence восстанавливается по новым соединениям |
| Падение PostgreSQL | REST отвечает `500`, WS-соединения живы, но команды завершаются `error`; после восстановления БД работа продолжается |
| Клиент молча «умер» | Серверный ping каждые 25 с, отсутствие pong 10 с → закрытие сокета и grace-таймер |
| Спам командами | Rate limit в памяти: чат, playback, `video.change`, `sync.request` |
| Комната переполнена | `409 room_full`, проверка под блокировкой строки комнаты |

**Ограничение MVP:** backend запускается одним процессом (`node dist/server.js` / `tsx src/server.ts`). In-memory
presence и rate limit не разделяются между процессами. При необходимости масштабирования
добавляется Redis (presence + pub/sub + rate limit), а контракты REST/WS не меняются. Это
осознанно отложено: для 10 участников и одного инстанса Redis не нужен.

## 10. Почему модульный монолит, а не микросервисы

- Домен маленький: комнаты, участники, сообщения, playback. Отдельный сервис на каждый модуль
  добавил бы сеть, retries и распределённые транзакции без выгоды.
- WebSocket-состояние и БД должны меняться согласованно; в одном процессе это транзакция и
  вызов функции, а не сага.
- Три разработчика работают в одном репозитории; границы модулей дают параллельность без
  инфраструктурной цены.
- Модульный монолит позволяет позже выделить `realtime` в отдельный процесс, не переписывая
  контракты: `websocket` уже изолирован и общается с доменом через сервисы.

## 11. Что осознанно не делаем

- не вводим event bus, CQRS, Redis и очереди;
- не храним историю позиций и не делаем «идеальную» синхронизацию кадр-в-кадр;
- не добавляем версионирование API сверх префикса `/api/v1`;
- не делаем soft-delete комнат и участников, кроме `left_at`/`status`;
- не строим абстракции «на будущее»: новый код появляется вместе с потребностью.
