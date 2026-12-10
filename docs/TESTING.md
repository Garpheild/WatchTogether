# Тестирование

## 1. Стратегия

Пирамида: много быстрых unit-тестов, меньше интеграционных, немного сквозных ручных проверок.
Главный риск проекта — рассинхронизация playback и конкурентные изменения состояния, поэтому
realtime- и playback-тесты обязательны, а не «если останется время».

| Уровень | Что проверяет | Инструменты | Где |
| --- | --- | --- | --- |
| Unit | Формулы, валидация, токены, лимиты, чистые функции | Vitest | `backend/tests/{playback,rateLimit,schema,tokens,youtube}.test.ts` |
| Integration | REST + БД + транзакции + миграции | Vitest, `fetch`, PostgreSQL | `backend/tests/integration.test.ts` |
| Realtime | WS handshake, события, broadcast, presence, reconnect | ручной чек-лист (автотестов WS пока нет) | раздел 5 |
| Frontend unit | Sync engine, сокет, парсинг ссылок | Vitest | `frontend/src/**/*.test.ts(x)` |
| Manual QA | Реальный YouTube, два браузера, сеть | чек-лист | раздел 7 |

**Не входит в MVP:** нагрузочное тестирование, тесты на все браузеры, автотесты против реального
YouTube, E2E Playwright (можно добавить позже без изменения архитектуры).

## 2. Backend: окружение тестов

- Обычный прогон (`yarn test`) не требует БД и Docker: работают unit-тесты.
- Интеграционный тест `tests/integration.test.ts` включается только при заданном
  `TEST_DATABASE_URL`; без него `describe.skipIf` пропускает его (в отчёте — 1 skipped).
- Для интеграционного теста нужна отдельная БД `watchtogether_test` с применёнными миграциями.
- Тесты не используют production-БД и не ходят в сеть (YouTube не вызывается).
- Playback-математика принимает `now: Date` аргументом, поэтому тесты детерминированы без `sleep`.

Пример интеграционного теста (`vitest.config.ts` + `describe.skipIf`):

```ts
const testDatabaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testDatabaseUrl)('REST integration', () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = testDatabaseUrl;
    const { createApp } = await import('../src/http/app.js');
    server = createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, resolve));
  });

  it('creates a room, joins a member and closes the room', async () => {
    const created = await fetch(`${baseUrl}/rooms`, { method: 'POST', /* ... */ });
    expect(created.status).toBe(201);
  });
});
```

## 3. Unit-тесты backend

| Файл | Что проверяется |
| --- | --- |
| `tests/tokens.test.ts` | Формат токена `wt_`, SHA-256-хеш, HMAC WS-ticket: подпись, `exp`, `room_code`, `jti`, повторное использование |
| `tests/youtube.test.ts` | Все поддерживаемые формы ссылок; отказ для чужих хостов, `javascript:`, IP, неверной длины id; канонический URL |
| `tests/playback.test.ts` | `currentPosition`: playing/paused, отрицательный elapsed, `updated_at` в будущем; no-op tolerance 0.25; tolerance play/pause 3 c; `revision` |
| `tests/rateLimit.test.ts` | Fixed window, token bucket, interval limiter: burst, восстановление, изоляция по ключу |
| `tests/schema.test.ts` | Zod-схемы REST и WS: допустимые значения, отказ на лишние поля и границы |

Требования: unit-тесты не открывают БД и не требуют Docker.

## 4. Интеграционные сценарии REST

Автоматизирован базовый сценарий в `tests/integration.test.ts`: создание комнаты, вход участника,
закрытие комнаты. Таблица ниже — полный чек-лист; остальные строки проверяются вручную или
добавляются в интеграционный тест по мере развития.

| Сценарий | Ожидание |
| --- | --- |
| Создание комнаты | `201`, `role = owner`, `access_token` один раз, `playback.video_id` из ссылки |
| Создание без `video_url` | `201`, `video_id = null`, `is_playing = false` |
| Создание с неверной ссылкой | `422 validation_error` |
| Join | `201`, `role = member`, участник в `participants` |
| Join в закрытую | `409 room_closed` |
| Join с занятым именем | `409 name_taken` (включая другой регистр) |
| Join 11-го | `409 room_full`; при 10 одновременных запросах — ровно 10 успешных |
| Join с несуществующим кодом | `404 room_not_found` |
| GET комнаты без токена | `401 invalid_token` |
| GET комнаты с токеном другой комнаты | `403 forbidden` |
| GET комнаты участником после `leave` | `403 forbidden` |
| GET закрытой комнаты | `200`, `status = "closed"` |
| История чата | Пагинация `before_id`, `has_more`, возрастающий порядок |
| `ws-ticket` | `200`, ticket одноразовый, чужой комнате не подходит, после `leave` — `403` |
| `leave` владельца | `409 owner_must_close` |
| `DELETE` не владельцем | `403 forbidden` |
| `DELETE` владельцем дважды | `204`, `room.closed` broadcast только один раз |
| Валидация | Пустое имя, имя > 32, текст > 500, лишнее поле → `422` |
| Rate limit | `429` + `Retry-After` |

Проверяется также, что `GET` никогда не возвращает `access_token`.

## 5. Сценарии WebSocket и синхронизации

Автотестов WebSocket в MVP нет: сценарии ниже проверяются вручную по чек-листу раздела 7.
Логика playback покрыта unit-тестами (`tests/playback.test.ts`), клиентская синхронизация —
`frontend/src/realtime/__tests__/syncEngine.test.ts`. Автоматизация WS — следующий шаг без
изменения архитектуры (сервер поднимается через `createServer(createApp())` на случайном порту,
клиент `ws` получает ticket через REST).

### Обязательные сценарии

| Сценарий | Ожидание |
| --- | --- |
| Handshake | `room.snapshot` первым событием; `you` совпадает с участником |
| Битый/использованный ticket | Handshake отклонён (HTTP 403) |
| `play` от member | `playback.state` с `reason = "command"` у всех, `revision + 1` |
| `pause` | `is_playing = false`, позиция у всех одинаковая |
| `seek` | Позиция обновлена, `is_playing` не изменился |
| `play` без видео | `error video_not_set`, состояние не меняется |
| `play` с устаревшей позицией (> 3 c) | `error stale_position`, broadcast нет |
| No-op `play` при уже играющем | Broadcast нет, отправитель получает `playback.state` |
| Новый участник во время play | Snapshot содержит `is_playing = true`, позицию и `updated_at` |
| `playback.sync.request` | Unicast `playback.state`, `reason = "sync_request"`, без broadcast |
| `room.sync.request` | `room.snapshot` с тем же `request_id` |
| `video.change` владельцем | `playback.state` с `reason = "video_change"`, позиция 0, пауза |
| `video.change` member'ом | `error forbidden`, состояние не меняется |
| `chat.send` | `chat.message` у всех, дедуп по `client_message_id`, порядок `message_id` |
| Пустой/длинный чат | `error validation_error`, соединение живо |
| Presence | `participant.joined` при подключении; `participant.left` после grace 15 c |
| Reconnect в течение grace | `participant.left` не отправляется, состояние восстанавливается snapshot'ом |
| Разрыв и reconnect | Snapshot актуален, `is_online` корректен, дубликатов участников нет |
| Две вкладки одного участника | Один `participant.joined`, offline только после закрытия обеих |
| `room.closed` | Broadcast, затем закрытие `4409`, повторный connect невозможен |
| Rate limit | `error rate_limited`, при спаме — `4429` |
| Неизвестный `type` | `error unsupported_event`, соединение живо |
| Размер > 4 КБ | Закрытие `1009` |

Playback-математика (`currentPosition`, `applyPlaybackCommand` в `backend/src/lib/playback.ts`)
принимает `now: Date` аргументом, поэтому проверяется детерминированно, без `sleep` и реального
времени — см. `backend/tests/playback.test.ts`.

Отдельно в ручном тесте проверяется отсутствие периодического broadcast: после команды события
не приходят, пока нет новой команды, `sync.request` или reconnect.

## 6. Frontend-тесты

| Файл | Проверки |
| --- | --- |
| `src/lib/room.test.ts` | Нормализация кода комнаты и invite-ссылок, отказ невалидных значений |
| `src/lib/youtube.test.ts` | Извлечение и валидация `video_id`, канонический URL |
| `src/realtime/__tests__/syncEngine.test.ts` | Загрузка видео, seek при дальнем расхождении, игнор старой `revision`, ожидание готовности плеера |
| `src/realtime/__tests__/socket.test.ts` | Подключение с ticket, реконнект после аварийного закрытия, фатальный `4401`, фильтрация сообщений |

Sync engine тестируется без реального DOM и YouTube: fake player реализует `PlayerAdapter` и
управляет `currentTime` вручную. React Testing Library установлена, но компонентные тесты в MVP
не написаны — UI проверяется вручную (раздел 7).

## 7. Ручные сценарии проверки

Выполняются в двух окнах браузера (обычное и приватное) с реальным YouTube. Chromium и Firefox —
минимум.

| № | Шаги | Ожидание |
| --- | --- | --- |
| 1 | Создать комнату с видео | Открывается `/r/{room_code}`, видео загружено, в списке один владелец |
| 2 | Скопировать ссылку, открыть в другом браузере, войти | Второй участник в списке, у обоих одинаковое состояние |
| 3 | Нажать play у второго участника | Владелец тоже начинает воспроизведение с той же позиции |
| 4 | Pause у владельца | У обоих пауза на одной позиции |
| 5 | Seek на 2 минуты у любого | У обоих позиция ≈ 2:00, расхождение < 1 c |
| 6 | Войти третьим во время play | Сразу видит актуальную позицию, без ручных действий |
| 7 | Отключить сеть у одного на 10 c | Баннер reconnect, после восстановления состояние синхронно |
| 8 | Закрыть вкладку участника | Через ~15 c участник исчезает из списка |
| 9 | Переключить вкладку в фон на 1 минуту | При возврате позиция корректируется watchdog'ом |
| 10 | Member пытается сменить видео | Кнопка недоступна; при попытке через API — `403`/`forbidden` |
| 11 | Owner меняет видео | У всех новое видео в паузе на 0:00 |
| 12 | Отправить сообщение | У всех появляется один раз, история сохраняется после перезагрузки |
| 13 | Ввести занятое имя | Ошибка «Имя занято», вход не выполняется |
| 14 | 11-й участник | Ошибка «Комната заполнена» |
| 15 | Owner закрывает комнату | У всех экран «Комната закрыта», reconnect не идёт |
| 16 | Перезагрузить страницу во время play | Восстановление сессии и актуальной позиции |
| 17 | Открыть ссылку без входа | Форма ввода имени, без доступа к чату/плееру |
| 18 | Заблокировать autoplay | Оверлей «Нажмите, чтобы синхронизироваться», после клика синхронизация |

Результаты фиксируются в PR/issue; найденные расхождения оформляются как bug с указанием
`revision`, `position_seconds`, `server_time` и времени события.

## 8. CI

```text
frontend job (ci.yml): yarn install --immutable → yarn lint → yarn typecheck → yarn test → yarn build
backend (локально):    yarn typecheck → yarn test [→ с TEST_DATABASE_URL интеграционный тест]
```

Требования:

- frontend-job обязателен для merge (реализован в `.github/workflows/ci.yml`);
- backend-job пока не настроен: backend-проверки запускаются локально перед PR;
- интеграционный тест включается через `TEST_DATABASE_URL` и требует БД `watchtogether_test`
  с применёнными миграциями;
- падение любого шага блокирует merge.

Текущее состояние CI и задача добавления backend-job — в
[TEAM_WORKFLOW.md](./TEAM_WORKFLOW.md#10-известные-задачи-процесса).

## 9. Критерии готовности MVP

MVP считается готовым, когда одновременно выполнено:

- [ ] создание комнаты, вход по ссылке, имя, лимит 10 — работают и покрыты тестами;
- [ ] play/pause/seek синхронизируются у 2+ участников, расхождение ≤ 1 c в ручном тесте;
- [ ] новый участник получает актуальное состояние без действий;
- [ ] reconnect восстанавливает состояние, presence не «залипает»;
- [ ] чат доставляет сообщения, сохраняет историю и защищён от дублей;
- [ ] список участников корректен, owner помечен, offline исчезает после grace;
- [ ] только owner меняет видео и закрывает комнату; member получает `403`/`forbidden`;
- [ ] закрытая комната недоступна для входа и WS;
- [ ] rate limit и валидация работают, ошибки имеют единый формат;
- [ ] `yarn lint`, `yarn typecheck`, `yarn test`, `yarn build` (frontend) и `yarn typecheck`, `yarn test` (backend) зелёные;
- [ ] CI зелёный, docs соответствуют реализации, CHANGELOG_DEV обновлён;
- [ ] ручные сценарии 1–18 пройдены в Chromium и Firefox;
- [ ] нет известных blocking-багов.
