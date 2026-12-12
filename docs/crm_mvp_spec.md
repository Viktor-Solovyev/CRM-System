# Спецификация MVP и дорожная карта CRM-системы

Документ фиксирует согласованные границы **MVP (v1.0)** для команды из **2 разработчиков** (1 Backend + 1 Frontend) на базе микросервисной архитектуры (`FastAPI + PostgreSQL + Kafka KRaft + Nginx Gateway + React JSX`).

---

## 1. Дорожная карта релизов

| Этап | Что входит |
| :--- | :--- |
| **MVP (v1.0)** | • Авторизация, инвайт-ссылки для сотрудников, `token_version`<br>• Редактируемое дерево отделов (`head_user_id`) + авторские роли (M2M, наслоение прав) + базовые пресеты прав<br>• Автопередача сделок и задач вверх по иерархии при увольнении сотрудника<br>• Воронки и настраиваемые стадии (базовый шаблон + 3 системные стадии: начальная, *Успех*, *Отказ*)<br>• Экран сделок: **Канбан** и **Список** + отдельная вкладка **«Все сделки»** (дедлайны и статусы)<br>• Карточка сделки: минимальные обязательные поля, настраиваемая видимость остальных полей, `amount` + `subject` (предмет сделки), ссылка на договор, компактная вкладка истории, проверка дублей<br>• Клиенты и Организации: полные юр. и банковские реквизиты, проверка дублей (мягкое предупреждение), согласие и обезличивание по 152-ФЗ<br>• Задачи: вкладка **«Задачи»** → подвкладки **«Мои задачи»**, **«Общие задачи»** (доски команд/отделов/компании с настройкой участников), **«Создать задачу»**; назначение на сотрудника или авторскую роль с кнопкой **«Взять в работу»**<br>• Отдельные чаты внутри каждой **сделки** и каждой **задачи** + `@упоминания` в реальном времени (WebSocket) |
| **Релиз v1.5** | • UI-конструктор гибкой матрицы прав доступа для ролей и отделов<br>• Шаблоны договоров с автозаполнением (`.docx` через `docxtpl`)<br>• Загрузка и хранение файлов-вложений (договоры, документы в чате)<br>• XML-экспорт и XML-импорт данных (миграция и резервная выгрузка) |
| **Релиз v2.0** | • Представления «Дела» и «Календарь» на экране сделок<br>• Автоматизация (роботы на стадиях воронок)<br>• CRM-формы (публичные ссылки для заявок с автосозданием сделки и задачи)<br>• База знаний (регламенты и скрипты)<br>• Интеграция с внешними мессенджерами |

---

## 2. Микросервисы и схемы PostgreSQL (с учётом задач и оргструктуры)

В единой БД `crm_db` добавляется модуль задач (**`tasks_service`** со схемой `tasks_schema`) — это сохраняет границы между CRM-воронкой и таск-трекером:

1. **`auth_service` (`auth_schema`)**
   - `users`: `user_id`, `email`, `full_name`, `password_hash`, `is_active`, `token_version`, `created_at`
   - `invites`: одноразовые ссылки-приглашения с токеном, сроком жизни и начальными отделами/ролями
   - `departments`: `department_id`, `name`, `parent_id` (дерево отделов), `head_user_id` (руководитель)
   - `roles`: `role_id`, `name`, `is_system`, `permissions_json` (авторские роли + пресеты прав)
   - `user_departments` (`user_id`, `department_id`) и `user_roles` (`user_id`, `role_id`) — многие-ко-многим, права складываются (`OR`)

2. **`contacts_service` (`contacts_schema`)**
   - `companies`: `company_id`, `name`, `inn`, `kpp`, `ogrn`, `legal_address`, `actual_address`, `bik`, `bank_account`, `corr_account`, `signatory_name`, `signatory_basis`, `phone`, `email`, `website`, `industry`, `owner_id`, `created_at`, `deleted_at`
   - `contacts`: `contact_id`, `company_id` (nullable), `first_name`, `last_name`, `middle_name`, `position`, `phone`, `extra_phone`, `email`, `messenger`, `source`, `comment`, `pdn_consent` (`boolean`), `pdn_consent_date`, `is_anonymized` (`boolean`), `owner_id`, `created_at`, `deleted_at`

3. **`deals_service` (`deals_schema`)**
   - `pipelines`: `pipeline_id`, `name`, `is_default`, `created_at`
   - `pipeline_stages`: `stage_id`, `pipeline_id`, `name`, `position`, `color`, `stage_kind` (`'initial' | 'normal' | 'won' | 'lost'`), `is_deletable`
   - `deals`: `deal_id`, `title`, `subject` (предмет сделки), `amount` (`NUMERIC(14,2)`), `currency`, `pipeline_id`, `stage_id`, `company_id`, `owner_id`, `contract_url`, `deadline_at`, `expected_close_date`, `closed_at`, `sort_order`, `custom_fields` (`JSONB`), `created_at`, `updated_at`, `deleted_at`
   - `deal_contacts`: `deal_id`, `contact_id`, `is_primary`, `role_in_deal`
   - `deal_field_preferences`: настройки видимости второстепенных полей карточки

4. **`tasks_service` (`tasks_schema`)**
   - `task_boards`: `board_id`, `name`, `description`, `scope_type` (`'company' | 'department' | 'team'`), `department_id` (nullable), `creator_id`, `created_at`
   - `task_board_members`: `board_id`, `user_id` (настройка доступа к конкретной доске в UI)
   - `task_board_columns`: колонки общей доски (`board_id`, `name`, `position`)
   - `tasks`: `task_id`, `title`, `description`, `status` (`'open' | 'in_progress' | 'done'`), `priority`, `deadline_at`, `deal_id` (nullable), `board_id` (nullable), `column_id` (nullable), `creator_id`, `assignee_user_id` (nullable), `assignee_role_id` (nullable), `taken_by_user_id` (nullable — заполняется кнопкой «Взять в работу»), `created_at`, `updated_at`

5. **`chat_activity_ws_service` (`activity_schema`)**
   - `activities`: история изменений сделок и задач (кто и что изменил)
   - `chats`: `chat_id`, `deal_id` (nullable), `task_id` (nullable) с `CHECK`-ограничением (либо к сделке, либо к задаче)
   - `chat_messages`: сообщения, ссылки, `@упоминания`
   - `notifications`: уведомления об `@упоминаниях`, новых задачах на роль и переданных сделках при увольнении

---

## 3. Ключевые бизнес-механики MVP

1. **Увольнение / деактивация сотрудника:**
   - `auth_service` переводит `is_active = false`, увеличивает `token_version` и публикует событие `user_deactivated` в Kafka.
   - `deals_service` и `tasks_service` вычисляют преемника по дереву `departments` (сначала `head_user_id` отдела сотрудника; если уволенный сам был руководителем или руководитель отсутствует — подъём к `parent_id` вплоть до корневого руководителя/директора) и массово переназначают активные сделки и незакрытые задачи.
2. **Задачи на авторскую роль:**
   - Если у задачи указан `assignee_role_id` и `taken_by_user_id IS NULL`, она отображается всем сотрудникам с этой ролью.
   - При нажатии **«Взять в работу»** (`POST /api/tasks/{id}/claim`) поле `taken_by_user_id` атомарно заполняется (`WHERE taken_by_user_id IS NULL`), чтобы двое сотрудников не взяли одну задачу одновременно.
3. **Проверка на дубли:**
   - Перед сохранением сделки/клиента/организации фронтенд вызывает `POST /api/.../check-duplicates` по названию сделки, телефону/email клиента или ИНН/названию организации и показывает неблокирующее предупреждение со ссылкой на совпадающие карточки.

---

## 4. Экраны Frontend (React JSX + CSS)

- **Вход и активация по инвайту** (`/login`, `/invite/:token`)
- **Воронки сделок** (`/deals`): переключатель воронок, режимы **Канбан** и **Список**, создание/редактирование воронки и стадий
- **Все сделки** (`/deals/all`): единый список сделок со всех воронок с акцентом на дедлайны, просрочки и статусы
- **Карточка сделки** (модалка или страница `/deals/:id`): основные + настраиваемые поля, привязанные Клиент/Организация, компактная вкладка **Истории**, встроенный **Чат сделки**, список задач по сделке
- **Клиенты и Организации** (`/contacts`, `/companies`): списки, поиск, карточки с полными реквизитами, проверка дублей, кнопка обезличивания по 152-ФЗ
- **Задачи** (раскрывающийся пункт меню в сайдбаре):
  - **Мои задачи** (`/tasks/my`)
  - **Общие задачи** (`/tasks/boards` и `/tasks/boards/:id` — список досок и канбан доски с настройкой участников)
  - **Создать задачу** (`/tasks/new`)
  - Внутри карточки задачи — детали, привязка к сделке/роли, кнопка «Взять в работу» и **Чат задачи**
- **Компания и сотрудники** (`/company`): редактируемое дерево отделов, авторские роли, список сотрудников и генерация ссылок-приглашений
