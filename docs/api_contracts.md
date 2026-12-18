# Контракты API, событий Kafka и принятые решения (v1.0)

## 1. Общие правила и контракты

- **Авторизация:** заголовок `Authorization: Bearer <jwt>`. Токен содержит `sub`, `tv` (`token_version`), `perms`, `roles`, `depts`.
- **Права на сделки:**
  - `deals.edit` — создание сделок, а также редактирование, перемещение и удаление **своих** сделок (`owner_id == current_user.user_id`).
  - `deals.edit_all` — редактирование, перемещение, переназначение `owner_id` и удаление **любых** сделок компании.
  - В пресете `Руководитель отдела` выданы оба разрешения (`deals.edit` и `deals.edit_all`).
- **Ошибки:** формат FastAPI `{"detail": "Текст ошибки на русском"}` с кодами `400`, `401`, `403`, `404`, `409`, `422`, `429`.
- **WebSocket:** подключение `ws(s)://<host>/ws?token=<jwt>`, подписка на комнаты `{"action": "subscribe", "room": "pipeline:<uuid>"}` (`deal:<uuid>`, `task:<uuid>`). Подписка на комнату проверяет доступ пользователя к сущности; при отказе отправляется `{"type": "error", "detail": "...", "room": "..."}`.

---

## 2. REST API через Nginx Gateway

### `auth_service` (`/api/auth`, `/api/users`, `/api/org`)

| Метод и путь | Назначение |
| :--- | :--- |
| `POST /api/auth/login` | Вход сотрудника (`email`, `password`), блокировка после 5 ошибок на 10 мин |
| `GET /api/auth/me` | Текущий пользователь, роли, отделы и объединённые права |
| `POST /api/auth/logout` | Увеличивает `token_version` для отзыва текущей сессии |
| `POST /api/auth/invites` | Создание одноразового приглашения с правом `users.invite`. `channel` — `link` по умолчанию, `email` через SMTP или `sms` через SMS.RU. Для ссылки `email` необязателен, для письма нужен `email`, для SMS — `phone`. Назначения отделов и ролей требуют `org.manage`. При `basic_access: true` сервер назначает роль «Базовый доступ» в каналах `email` и `sms` без дополнительных ролей и отделов. Ответ содержит `invite_path` и абсолютный `invite_url` при настроенном адресе CRM. |
| `GET /api/auth/invites/{token}` | Проверка статуса приглашения |
| `POST /api/auth/invites/{token}/accept` | Активация приглашения и выдача JWT. Если `GET` вернул `email: null`, передайте `email` для входа вместе с ФИО и паролем. |
| `GET /api/users` | Список сотрудников для выбора и назначений |
| `GET /api/users/profile`, `PATCH /api/users/profile` | Свой профиль. Принимает основные поля, в том числе `full_name` и `avatar`, список выбранных `profile_fields` и частичное обновление `profile_data` с необязательным `nickname`. До первого выбора список пуст. Пустой массив снимает все отметки. Снятие отметки сохраняет значение поля. Владелец всегда видит ФИО, аватар, рабочий email и заполненные должность, отделы и роли. Остальные заполненные поля отображаются по выбору владельца. Даты передаются в формате `YYYY-MM-DD`. Значение `birth_date: null` очищает дату. |
| `GET /api/users/{id}` | Карточка для авторизованных коллег. Имя, аватар, рабочий email, статус, должность, роли и отделы доступны всегда. `profile_fields` содержит выбор дополнительных полей. Дата рождения доступна при включённом `share_birth_date`, возраст вычисляет интерфейс. Выбранные поля для документов и их значения доступны только владельцу. |
| `POST /api/users` | Ручная регистрация сотрудника с правом `org.manage`. Передайте `email`, `full_name`, `password` и при необходимости `role_ids`, `department_ids`. Возвращает данные созданного сотрудника. |
| `POST /api/users/{id}/deactivate` | Деактивация, рост `token_version`, расчёт преемника и надёжная отправка `user_deactivated` через `auth_schema.outbox_events` |
| `DELETE /api/users/{id}` | Перемещение сотрудника в архив на семь дней. Активная учётная запись блокируется, открытая работа передаётся через тот же процесс, что при деактивации. |
| `GET /api/users/deleted` | Архив сотрудников для пользователей с `org.manage`. Возвращает даты удаления и окончания срока восстановления. |
| `POST /api/users/{id}/restore` | Восстановление до истечения семи дней. Сотрудник становится активным. Роли, отделы и руководящие назначения сбрасываются. Переданная работа остаётся у преемника. |
| `GET/PATCH /api/org/company` | Настройка директора компании (`director_user_id`) |
| `GET /api/org/scope` | Актуальные права пользователя, отделы, дочерние отделы и списки их сотрудников |
| `GET/POST/PATCH/DELETE /api/org/departments` | Дерево отделов и команд (`unit_type`, `description`, `parent_id`, `head_user_id`, `member_ids`, `transfer_mode`) |
| `GET/POST/PATCH/DELETE /api/org/roles` | Авторские роли, матрица прав и привязка `user_ids` / `department_ids` |
| `PUT /api/org/roles/{id}/assignments` | Привязка сотрудников и отделов к роли в матрице прав |
| `GET/PUT /api/org/users/{id}/assignments` | Просмотр и замена прямых назначений активного сотрудника с правом `org.manage`. В `role_ids` входят назначенные напрямую роли, в `department_ids` — членство в отделах. При сохранении сервер возвращает актуальный контекст сотрудника с учётом унаследованных прав. |

Поле `delivery_status` в ответе создания приглашения сообщает, создана ли ссылка для ручной передачи (`link`), принял ли сервис сообщение (`sent`), отсутствуют ли настройки доставки (`unavailable`) или сервис не подтвердил отправку (`failed`). При недоступности доставки ссылка остаётся действительной для ручной передачи.

**Пример ответа `POST /api/users/{id}/deactivate`:**
```json
{
  "status": "deactivated",
  "user_id": "uuid",
  "successor_user_id": "uuid-or-null",
  "event_id": "uuid",
  "delivery_status": "delivered",
  "transfer_status": "transferred"
}
```
Возможные значения `delivery_status`: `"delivered"` (Kafka подтвердила приём) | `"queued"` (событие записано в `outbox_events` и будет доставлено ретранслятором после восстановления Kafka) | `"skipped"` (`"already_deactivated"`).

### `contacts_service` (`/api/contacts`, `/api/companies`)

| Метод и путь | Назначение |
| :--- | :--- |
| `GET/POST /api/companies`, `GET/PATCH/DELETE /api/companies/{id}` | Организации с юридическими и банковскими реквизитами |
| `POST /api/companies/check-duplicates` | Проверка совпадений по `inn` и названию |
| `GET/POST /api/contacts`, `GET/PATCH/DELETE /api/contacts/{id}` | Клиенты и привязка к организации |
| `POST /api/contacts/check-duplicates` | Проверка совпадений по `phone` и `email` |
| `POST /api/contacts/{id}/anonymize` | Обезличивание ПДн клиента по 152-ФЗ |

Оба списка сортируются до применения `limit` и `offset`. `sort_dir` принимает `asc` или `desc`. Для контактов `sort_by` принимает `name`, `company_name`, `phone` или `email`, для организаций — `name`, `inn`, `kpp`, `phone` или `email`.

### `deals_service` (`/api/pipelines`, `/api/deals`)

| Метод и путь | Назначение |
| :--- | :--- |
| `GET/POST/DELETE /api/pipelines` | Воронки (`DELETE /api/pipelines/{id}` для недефолтной без активных сделок) и стадии (`initial`, `normal`, `won`, `lost`) |
| `POST /api/pipelines/{id}/stages` | Добавление промежуточной стадии перед терминальными |
| `PATCH /api/pipelines/{id}/stages/{stage_id}` | Переименование или изменение цвета стадии (`{"name": "...", "color": "#..."}`) |
| `PUT /api/pipelines/{id}/stages/reorder` | Изменение порядка стадий (`{"stage_ids": [...]}`; `initial` — первая, `won`/`lost` — в конце) |
| `DELETE /api/pipelines/{id}/stages/{stage_id}` | Удаление промежуточной стадии (`is_deletable = TRUE`, без сделок) |
| `GET/POST /api/deals`, `GET/PATCH/DELETE /api/deals/{id}` | Сделки. Список поддерживает фильтры, сортировку и постраничную загрузку. |
| `GET /api/deals/filter-options` | Уникальные пары воронок и стадий видимых сделок. В `items` возвращаются `pipeline_id`, `pipeline_name`, `stage_id`, `stage_name`. |
| `POST /api/deals/check-duplicates` | Проверка совпадений по названию сделки |
| `PATCH /api/deals/{id}/move` | Перемещение карточки на Kanban (`stage_id`, `prev_sort_order`, `next_sort_order`) |
| `GET/PUT /api/deals/preferences/fields` | Настройка видимых необязательных полей карточки |

Фильтры `GET /api/deals` можно комбинировать. `q` ищет по названию и предмету сделки, воронке, стадии, сумме, валюте и дедлайну, включая пометку «Просрочено». `search_timezone` задаёт часовой пояс для поиска по дате дедлайна, по умолчанию UTC. `pipeline_id`, `stage_id` и `owner_id` принимают UUID. `status` принимает `open`, `won` или `lost`. `overdue=true` оставляет незакрытые сделки с истекшим дедлайном.

Границы суммы `amount_min` и `amount_max` включительные. Границы дедлайна `deadline_from` и `deadline_to` передаются в ISO 8601 с часовым поясом. Начальная граница включительная, конечная исключительная. Клиент передаёт начало следующего локального дня как верхнюю границу, чтобы включить в фильтр весь выбранный день.

`sort_by` принимает `title`, `pipeline`, `stage`, `amount`, `deadline` или `owner`. Для `owner` используется имя ответственного из справочника сотрудников. `sort_dir` принимает `asc` или `desc`. Сделки без дедлайна при сортировке по сроку идут в конце. Фильтрация и сортировка применяются перед `limit` и `offset`.

**Обновление контактов в `PATCH /api/deals/{id}` (опциональные поля):**
```json
{
  "primary_contact_id": "uuid-or-null",
  "contact_ids": ["uuid-1", "uuid-2"]
}
```

### `tasks_service` (`/api/boards`, `/api/tasks`)

| Метод и путь | Назначение |
| :--- | :--- |
| `GET/POST /api/boards`, `PATCH/DELETE /api/boards/{id}`, `POST /api/boards/{id}/join` | Доски задач (`visibility`: `'public' \| 'private'`, `accent_color`, `preview_data_uri`, `columns` со `status_code`: `"open" \| "in_progress" \| "review" \| "done" \| null`). Приватные доски видны только участникам и `*`. |
| `POST /api/boards/{id}/columns`, `PATCH /api/boards/{id}/columns/reorder`, `PATCH/DELETE /api/boards/{id}/columns/{cid}` | Добавление колонок прямо на доске, изменение порядка (DnD), переименование и удаление колонок |
| `GET /api/boards/{id}/preview.svg` | SVG-изображение превью канбан-доски (`?theme=dark\|light`, пересчёт при `preview_dirty`) |
| `GET /api/boards/invites/my`, `GET/POST /api/boards/{id}/invites`, `POST /api/boards/invites/{id}/respond` | Персональные приглашения в закрытые/открытые доски и ответ (`accept`/`decline`) |
| `PUT /api/boards/{id}/members`, `DELETE /api/boards/{id}/members/{uid}` | Управление составом и ролями участников (`owner`/`editor`/`member`) |
| `GET /api/tasks/employees`, `GET /api/tasks/employees/{user_id}` | Обзор доступных по правам сотрудников (`tasks.view_department\|subdepartments\|all`) с их персональной доской и задачами |
| `GET /api/tasks` | Выборка задач (`scope=my\|role\|created\|department\|subdepartments\|all`, `board_id`, `deal_id`, `status`, `q` по названию, `limit`, `offset`). Возвращает также `assignee_ids`, `board_name`, `board_accent_color`, `column_name`, `is_overdue`. |
| `GET /api/tasks/{id}` | Получение одной задачи с проверкой прав доступа (`403` / `404`) |
| `POST /api/tasks`, `PATCH/DELETE /api/tasks/{id}` | Создание, обновление (синхронизация `column_id`, `status` и соисполнителей `task_assignees`), удаление |
| `POST /api/tasks/{id}/claim` | Атомарное взятие задачи авторской роли (`WHERE taken_by_user_id IS NULL AND status <> 'done'`, перенос колонки в «В работе») |

**Пример ответа `GET /api/tasks/{id}`:**
```json
{
  "task_id": "uuid",
  "title": "Подготовить договор",
  "description": "",
  "status": "in_progress",
  "priority": "Средний",
  "deadline_at": "2026-12-20T18:00:00+00:00",
  "deal_id": "uuid-or-null",
  "board_id": "uuid-or-null",
  "column_id": "uuid-or-null",
  "creator_id": "uuid",
  "assignee_user_id": null,
  "assignee_role_id": "uuid",
  "taken_by_user_id": "uuid",
  "sort_order": 1000,
  "created_at": "2026-12-14T15:00:00+00:00",
  "updated_at": "2026-12-14T15:01:00+00:00"
}
```

### `chat_activity_ws_service` (`/api/activities`, `/api/chats`, `/api/notifications`, `/ws`)

| Метод и путь | Назначение |
| :--- | :--- |
| `GET /api/activities?entity_type=&entity_id=` | Лента изменений по сделке/задаче (с проверкой доступа к объекту) |
| `GET/POST /api/chats/{entity_type}/{entity_id}/messages` | Сообщения отдельного чата сделки/задачи и `@упоминания` (уведомление уходит только активному сотруднику с доступом к объекту) |
| `GET /api/chats/messenger?kind=direct\|group` | Личные и групповые диалоги текущего участника. Каждый элемент содержит `chat_id`, `kind`, `name`, `member_ids`, `last_message`, `last_message_at` и `unread_count`. Без `kind` возвращаются оба вида. |
| `POST /api/chats/messenger` | Создание диалога. Поля `kind`, `member_ids` (активные собеседники), `name` (обязательно для группы). Автор включается автоматически. Повторный личный диалог возвращает существующий `chat_id`. |
| `GET/POST /api/chats/room/{chat_id}/messages` | История и отправка сообщения участником. История всех чатов поддерживает `limit` и `before` с ID самого раннего загруженного сообщения. `has_more` показывает наличие предыдущих сообщений. |
| `POST /api/chats/messenger/{chat_id}/read` | Отметить уведомления комнаты прочитанными по указанное сообщение включительно. Тело запроса `{"message_id":"uuid"}`. |
| `GET /api/notifications`, `POST /api/notifications/{id}/read` | Уведомления пользователя (`payload` возвращается объектом JSON `{entity_type, entity_id, message_id}`) |
| `WS /ws?token=<jwt>` | Real-time обновления доски, истории, чата и уведомлений |

**Пример запроса создания личного диалога**

```json
{"kind":"direct","member_ids":["0c282c78-acb4-42ee-bf23-50843b4980d4"]}
```

Для группы передаются `"kind":"group"`, название и участники. При неверном составе сервер возвращает `400`, неучастник получает `404` на запрос истории. Ответ создания содержит `chat_id` и `kind`.

Подписка `room:{chat_id}` доступна участникам. После сохранения сообщения сервер посылает в комнату `chat_updated`, а клиенты перечитывают историю с проверкой активной сессии. На создание диалога приходит персональное событие `messenger_updated`. Уведомления о новых сообщениях имеют `payload.entity_type = "room"`, `entity_id`, `message_id` и `room_kind`.

---

## 3. Конверт событий Apache Kafka

Все события публикуются в едином формате:

```json
{
  "event_id": "uuid",
  "event_type": "deal_stage_changed",
  "event_version": 1,
  "occurred_at": "2026-12-14T12:00:00+00:00",
  "entity_type": "deal",
  "entity_id": "uuid",
  "actor_id": "uuid",
  "payload": {}
}
```

- `crm.deals.events`: `deal_created`, `deal_updated`, `deal_stage_changed`
- `crm.contacts.events`: `company_created`, `contact_created`, `contact_anonymized`
- `crm.tasks.events`: `task_created`, `task_claimed`, `board_invite_created`
- `crm.users.events`: `user_deactivated` (содержит `deactivated_user_id` и `successor_user_id`)

---

## 4. Зафиксированные решения по открытым вопросам из `AGENTS.md` (раздел 8)

1. **Источник истории:** первичная запись истории выполняется в `activity_schema.activities` консьюмером `chat_activity_ws_service` с идемпотентностью по уникальному `event_id` (`ON CONFLICT (event_id) DO NOTHING`).
2. **Недоступность Kafka:** для критичного события `user_deactivated` в `auth_service` используется **Transactional Outbox** (`auth_schema.outbox_events`) + фоновый ретранслятор, а потребители (`deals_service`, `tasks_service`) ведут таблицы `processed_events` для идемпотентной обработки по `event_id`.
3. **Преемник при деактивации:** единый расчёт `successor_user_id` выполняется в `auth_service` по иерархии отделов (`head_user_id` -> `parent_id`) и передаётся в событии `user_deactivated`; `deals_service` и `tasks_service` переназначают только активные сделки (`closed_at IS NULL`) и незакрытые задачи (`status <> 'done'`). При отсутствии преемника возвращается `successor_user_id: null`, `transfer_status: "no_successor"`.
4. **Стадии сделок:** при переходе в `won`/`lost` выставляется `closed_at = now()`, при возврате в открытую стадию `closed_at = NULL`. Удаление стадии разрешено только при `is_deletable = TRUE` и отсутствии активных сделок. Перенумерация `sort_order` выполняется автоматически при `gap <= 1`.
5. **Исполнение задачи роли:** при `assignee_role_id IS NOT NULL` и `taken_by_user_id IS NULL` задача доступна всем обладателям роли; кнопка «Взять в работу» атомарно закрепляет `taken_by_user_id` и переводит задачу в `in_progress` (и в колонку «В работе» на доске).
