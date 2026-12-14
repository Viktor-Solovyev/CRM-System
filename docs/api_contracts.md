# Контракты API, событий Kafka и принятые решения (v1.0)

## 1. Общие правила и контракты

- **Авторизация:** заголовок `Authorization: Bearer <jwt>`. Токен содержит `sub`, `tv` (`token_version`), `perms`, `roles`, `depts`.
- **Ошибки:** формат FastAPI `{"detail": "Текст ошибки на русском"}` с кодами `400`, `401`, `403`, `404`, `409`, `429`.
- **WebSocket:** подключение `ws(s)://<host>/ws?token=<jwt>`, подписка на комнаты `{"action": "subscribe", "room": "pipeline:<uuid>"}` (`deal:<uuid>`, `task:<uuid>`).

---

## 2. REST API через Nginx Gateway

### `auth_service` (`/api/auth`, `/api/users`, `/api/org`)

| Метод и путь | Назначение |
| :--- | :--- |
| `POST /api/auth/login` | Вход сотрудника (`email`, `password`), блокировка после 5 ошибок на 10 мин |
| `GET /api/auth/me` | Текущий пользователь, роли, отделы и объединённые права |
| `POST /api/auth/logout` | Увеличивает `token_version` для отзыва текущей сессии |
| `POST /api/auth/invites` | Создание одноразовой ссылки-приглашения `/invite/:token` |
| `GET /api/auth/invites/{token}` | Проверка статуса приглашения |
| `POST /api/auth/invites/{token}/accept` | Регистрация по приглашению и выдача JWT |
| `GET /api/users`, `PATCH /api/users/profile` | Список сотрудников и обновление профиля |
| `POST /api/users/{id}/deactivate` | Деактивация, рост `token_version`, расчёт преемника и событие `user_deactivated` |
| `GET/POST/PATCH/DELETE /api/org/departments` | Дерево отделов (`parent_id`, `head_user_id`) |
| `GET/POST/PATCH/DELETE /api/org/roles` | Авторские роли и пресеты прав |
| `PUT /api/org/users/{id}/assignments` | Назначение отделов и ролей сотруднику |

### `contacts_service` (`/api/contacts`, `/api/companies`)

| Метод и путь | Назначение |
| :--- | :--- |
| `GET/POST /api/companies`, `GET/PATCH/DELETE /api/companies/{id}` | Организации с юридическими и банковскими реквизитами |
| `POST /api/companies/check-duplicates` | Проверка совпадений по `inn` и названию |
| `GET/POST /api/contacts`, `GET/PATCH/DELETE /api/contacts/{id}` | Клиенты и привязка к организации |
| `POST /api/contacts/check-duplicates` | Проверка совпадений по `phone` и `email` |
| `POST /api/contacts/{id}/anonymize` | Обезличивание ПДн клиента по 152-ФЗ |

### `deals_service` (`/api/pipelines`, `/api/deals`)

| Метод и путь | Назначение |
| :--- | :--- |
| `GET/POST /api/pipelines` | Воронки и стадии (`initial`, `normal`, `won`, `lost`) |
| `POST/DELETE /api/pipelines/{id}/stages` | Управление промежуточными стадиями (`is_deletable = TRUE`) |
| `GET/POST /api/deals`, `GET/PATCH/DELETE /api/deals/{id}` | Сделки (фильтры `pipeline_id`, `stage_id`, `status`, `overdue`, `q`) |
| `POST /api/deals/check-duplicates` | Проверка совпадений по названию сделки |
| `PATCH /api/deals/{id}/move` | Перемещение карточки на Kanban (`stage_id`, `prev_sort_order`, `next_sort_order`) |
| `GET/PUT /api/deals/preferences/fields` | Настройка видимых необязательных полей карточки |

### `tasks_service` (`/api/boards`, `/api/tasks`)

| Метод и путь | Назначение |
| :--- | :--- |
| `GET/POST /api/boards`, `PUT /api/boards/{id}/members` | Общие доски задач и настройка участников |
| `GET/POST /api/tasks`, `PATCH/DELETE /api/tasks/{id}` | Задачи (`scope=my\|role\|created`, `board_id`, `deal_id`) |
| `POST /api/tasks/{id}/claim` | Атомарное взятие задачи авторской роли (`WHERE taken_by_user_id IS NULL`) |

### `chat_activity_ws_service` (`/api/activities`, `/api/chats`, `/api/notifications`, `/ws`)

| Метод и путь | Назначение |
| :--- | :--- |
| `GET /api/activities?entity_type=&entity_id=` | Лента изменений по сделке/задаче |
| `GET/POST /api/chats/{entity_type}/{entity_id}/messages` | Сообщения отдельного чата сделки или задачи и `@упоминания` |
| `GET /api/notifications`, `POST /api/notifications/{id}/read` | Уведомления пользователя |
| `WS /ws?token=<jwt>` | Real-time обновления доски, истории, чата и уведомлений |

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
- `crm.tasks.events`: `task_created`, `task_claimed`
- `crm.users.events`: `user_deactivated` (содержит `deactivated_user_id` и `successor_user_id`)

---

## 4. Зафиксированные решения по открытым вопросам из `AGENTS.md` (раздел 8)

1. **Источник истории:** первичная запись истории выполняется в `activity_schema.activities` консьюмером `chat_activity_ws_service` с идемпотентностью по уникальному `event_id` (`ON CONFLICT (event_id) DO NOTHING`).
2. **Преемник при деактивации:** единый расчёт `successor_user_id` выполняется в `auth_service` по иерархии отделов (`head_user_id` -> `parent_id`) и передаётся в событии `user_deactivated`; `deals_service` и `tasks_service` переназначают только активные сделки (`closed_at IS NULL`) и незакрытые задачи (`status <> 'done'`).
3. **Стадии сделок:** при переходе в `won`/`lost` выставляется `closed_at = now()`, при возврате в открытую стадию `closed_at = NULL`. Удаление стадии разрешено только при `is_deletable = TRUE` и отсутствии активных сделок. Перенумерация `sort_order` выполняется автоматически при `gap <= 1`.
4. **Исполнение задачи роли:** при `assignee_role_id IS NOT NULL` и `taken_by_user_id IS NULL` задача доступна всем обладателям роли; кнопка «Взять в работу» атомарно закрепляет `taken_by_user_id`.
