# Микросервисная архитектура CRM-системы (по принципам Task-Tracker)

Документ описывает микросервисную архитектуру self-hosted CRM-системы на стеке **Python (FastAPI) + PostgreSQL + Apache Kafka + Nginx API Gateway + React (Vite)**. Архитектура спроектирована с сохранением подходов, структуры репозитория и инфраструктурных паттернов проекта [Task-Tracker](https://github.com/shabekoslava/Task-Tracker.git).

---

## 1. Соответствие принципам Task-Tracker

В `Task-Tracker` используется практичный self-hosted паттерн «единый Docker-репозиторий для микросервисов»:

- **Единый `backend/Dockerfile` и общая кодовая база микросервисов** в `backend/microservices/<service>/main.py` — каждый сервис запускается отдельным контейнером через свою команду `uvicorn`.
- **Nginx API Gateway** (`backend/microservices/gateway/nginx.conf`) с Docker DNS `resolver 127.0.0.11` маршрутизирует REST (`/api/*`) и WebSocket (`/ws`) трафик.
- **Frontend-контейнер (`frontend/`)** на `node:20-alpine` + `nginx:stable-alpine` раздаёт React/Vite SPA и проксирует `/api` и `/ws` в `gateway:80`.
- **Асинхронная связность через Apache Kafka** (`aiokafka`): сервисы публикуют доменные события, а WebSocket-сервис подписывается на топики и рассылает обновления в браузеры в реальном времени.
- **Авторизация:** JWT (`python-jose`, `HS256`) + `bcrypt` с `PASSWORD_PEPPER` из `.env`.

### Маппинг сервисов: Task-Tracker → CRM

| Сервис в Task-Tracker | Аналог в CRM | Зона ответственности |
| :--- | :--- | :--- |
| `auth_service` | **`auth_service`** | Вход, JWT-токены, сотрудники, роли (`admin`, `manager`, `viewer`), профиль |
| `board_service` | **`deals_service`** | Воронки продаж, этапы, единая сущность сделок (лид как начальная стадия оформления/подтверждения), перемещение карточек на Kanban |
| *(в составе board)* | **`contacts_service`** | Компании, контакты, привязка к сделкам, поиск по клиентам |
| `chat_ws_service` | **`chat_activity_ws_service`** | Лента активности из Kafka, личные и групповые диалоги, чаты сделок и задач, `@упоминания` и обновления по WebSocket |
| `gateway` (Nginx) | **`gateway` (Nginx)** | Единая точка входа для API и WebSocket |
| `frontend` (React/Vite) | **`frontend` (React JSX + CSS)** | Клиентское приложение + Nginx reverse-proxy к `gateway` |

---

## 2. Общая схема архитектуры и потоков данных

```mermaid
flowchart LR
    Browser["Браузер пользователя"] --> Front["frontend (Nginx + React/Vite SPA)"]
    Front -->|"/api/*"| GW["gateway (Nginx API Gateway :80)"]
    Front -->|"/ws"| GW

    GW -->|"/api/auth, /api/users"| Auth["auth-service (FastAPI)"]
    GW -->|"/api/contacts, /api/companies"| Contacts["contacts-service (FastAPI)"]
    GW -->|"/api/pipelines, /api/deals"| Deals["deals-service (FastAPI)"]
    GW -->|"/api/activities, /api/chats, /ws"| ActWS["chat-activity-ws-service (FastAPI + WS)"]

    Auth --> PG[("PostgreSQL 16 (схемы по сервисам)")]
    Contacts --> PG
    Deals --> PG
    ActWS --> PG

    Contacts -->|"crm.contacts.events"| Kafka[["Apache Kafka (KRaft)"]]
    Deals -->|"crm.deals.events"| Kafka
    Kafka -->|"Consumer: аудит + push в WS"| ActWS
```

### Ключевой сценарий (перемещение сделки на Kanban)

```mermaid
sequenceDiagram
    actor Manager as Менеджер (React)
    participant GW as Nginx Gateway
    participant Deals as deals-service
    participant PG as PostgreSQL (deals_schema)
    participant Kafka as Kafka (crm.deals.events)
    participant ActWS as activity-ws-service

    Manager->>GW: PATCH /api/deals/{id}/move (JWT)
    GW->>Deals: Проксирует запрос
    Deals->>PG: Обновляет stage_id и sort_order
    Deals->>Kafka: Публикует событие deal_stage_changed
    Deals-->>Manager: 200 OK (обновлённая сделка)
    Kafka-->>ActWS: Читает deal_stage_changed
    ActWS->>PG: Пишет запись в activity_schema.activities
    ActWS-->>Manager: WebSocket broadcast (обновить доску и ленту)
```

---

## 3. Структура проекта (в стиле Task-Tracker)

```text
crm-system/
├── .env.example
├── docker-compose.yml
├── backend/
│   ├── Dockerfile
│   ├── requirements.txt
│   └── microservices/
│       ├── __init__.py
│       ├── shared/                   # Общие утилиты (JWT verify, config, healthcheck)
│       │   ├── auth.py
│       │   └── database.py
│       ├── gateway/
│       │   └── nginx.conf            # Маршрутизация /api/* и /ws
│       ├── auth_service/
│       │   ├── main.py
│       │   └── schema.sql            # Схема auth_schema
│       ├── contacts_service/
│       │   ├── main.py
│       │   └── schema.sql            # Схема contacts_schema
│       ├── deals_service/
│       │   ├── main.py
│       │   └── schema.sql            # Схема deals_schema
│       └── chat_activity_ws_service/
│           ├── main.py               # REST /api/activities, /api/chats + WS /ws + Kafka Consumer
│           └── schema.sql            # Схема activity_schema (лента, чаты, уведомления)
└── frontend/
    ├── Dockerfile
    ├── nginx.conf                    # SPA try_files + proxy_pass на gateway:80
    ├── package.json
    └── src/
        ├── components/               # KanbanBoard, DealCard, ActivityFeed, Sidebar
        ├── pages/                    # Auth, DealsBoard, DealDetails, Contacts, Companies, Messenger
        ├── styles/
        ├── App.jsx
        └── main.jsx
```

> [!NOTE]
> Фронтенд собирается на привычном для команды стеке **React (JSX) + Vite + CSS** (без лишних UI-библиотек, аналогично `Task-Tracker`), что позволяет переиспользовать компоненты вроде `Sidebar`, `ProjectBoard`/`Card` и `Messenger`.

> [!TIP]
> Вынесение `microservices/shared/` избавляет от дублирования кода проверки JWT и хеширования паролей (в `Task-Tracker` похожая логика была продублирована между `auth_service` и `board_service`).

---

## 4. База данных PostgreSQL (изоляция схем)

Для self-hosted установки у одного клиента удобно держать **один контейнер PostgreSQL** (простой бэкап одним `pg_dump`), но логически изолировать микросервисы через **отдельные схемы PostgreSQL** (вместо общих таблиц без границ). Сервисы не делают `JOIN` в чужие схемы — связи хранятся по `UUID` и поддерживаются событиями через Kafka.

```mermaid
erDiagram
    AUTH_USERS {
        uuid user_id PK
        varchar email UK
        varchar full_name
        varchar password_hash
        varchar role
        boolean is_active
        timestamptz created_at
    }

    CONTACTS_COMPANIES {
        uuid company_id PK
        varchar name
        varchar industry
        varchar website
        varchar phone
        varchar email
        jsonb custom_fields
        uuid owner_id
        timestamptz created_at
        timestamptz deleted_at
    }

    CONTACTS_PEOPLE {
        uuid contact_id PK
        uuid company_id FK
        varchar first_name
        varchar last_name
        varchar position
        varchar phone
        varchar email
        jsonb custom_fields
        uuid owner_id
        timestamptz created_at
        timestamptz deleted_at
    }

    DEALS_PIPELINES {
        uuid pipeline_id PK
        varchar name
        boolean is_default
    }

    DEALS_STAGES {
        uuid stage_id PK
        uuid pipeline_id FK
        varchar name
        int position
        varchar color
        boolean is_won
        boolean is_lost
    }

    DEALS_ITEMS {
        uuid deal_id PK
        varchar title
        numeric amount
        varchar currency
        uuid pipeline_id FK
        uuid stage_id FK
        uuid company_id
        uuid primary_contact_id
        uuid owner_id
        int sort_order
        date expected_close_date
        jsonb custom_fields
        timestamptz created_at
        timestamptz updated_at
        timestamptz deleted_at
    }

    DEALS_CONTACTS {
        uuid deal_id PK
        uuid contact_id PK
        varchar role_in_deal
    }

    ACTIVITY_EVENTS {
        uuid activity_id PK
        varchar entity_type
        uuid entity_id
        varchar event_type
        jsonb payload
        uuid author_id
        timestamptz created_at
    }

    CONTACTS_COMPANIES ||--o{ CONTACTS_PEOPLE : "сотрудники"
    DEALS_PIPELINES ||--|{ DEALS_STAGES : "этапы"
    DEALS_STAGES ||--o{ DEALS_ITEMS : "сделки"
    DEALS_ITEMS ||--o{ DEALS_CONTACTS : "участники"
```

### Детали реализации схем

1. **4 схемы в одной БД (`crm_db`):**
   - `auth_schema`: `users`
   - `contacts_schema`: `companies`, `contacts`
   - `deals_schema`: `pipelines`, `stages`, `deals`, `deal_contacts`
   - `activity_schema`: `activities`, `chats`, `chat_members`, `chat_messages`, `notifications` (для `@упоминаний`)
2. **Поиск по контактам и сделкам:** расширение `pg_trgm` + GIN-индексы на `name`, `first_name`, `last_name`, `phone`, `email`, `title`.
3. **Kanban-сортировка:** `sort_order` с шагом `1000` (при перетаскивании вычисляется среднее значение, обновляется только одна карточка).
4. **Агрегация имён на фронтенде / в событиях:** в `payload` Kafka-событий (`deal_stage_changed`, `deal_created`) сразу передаются человекочитаемые метаданные (`stage_name`, `deal_title`, `author_name`), чтобы `activity_ws_service` сохранял готовую для отображения ленту активности без синхронных HTTP-запросов обратно в `deals_service`.

---

## 5. Контракты API и Kafka-события

### Маршрутизация Nginx API Gateway (`gateway/nginx.conf`)

| Путь | Upstream сервис | Примечание |
| :--- | :--- | :--- |
| `/api/auth`, `/api/users` | `http://auth-service:8000` | Логин, регистрация сотрудников админом, профиль |
| `/api/contacts`, `/api/companies` | `http://contacts-service:8000` | CRUD и поиск по справочникам клиентов |
| `/api/pipelines`, `/api/deals` | `http://deals-service:8000` | Воронки, этапы, сделки, `PATCH /api/deals/{id}/move` |
| `/api/activities`, `/api/chats`, `/api/notifications` | `http://chat-activity-ws-service:8000` | Лента активности, переписка и уведомления. Личные и групповые комнаты проверяют состав участников. |
| `/ws` | `http://chat-activity-ws-service:8000` | WebSocket (`Upgrade`, `Connection "upgrade"`) для чата, уведомлений и живого Kanban |

### Топики Apache Kafka

- **`crm.deals.events`**:
  - `deal_created` — новая сделка (кто создал, сумма, этап, привязанные контакт/компания)
  - `deal_stage_changed` — смена этапа на Kanban (`from_stage`, `to_stage`)
  - `deal_updated` — изменение суммы, ответственного или срока закрытия
  - `deal_deleted` — мягкое удаление сделки
- **`crm.contacts.events`**:
  - `contact_created` / `contact_updated`
  - `company_created` / `company_updated`

> [!NOTE]
> `chat-activity-ws-service` подписывается на оба топика в consumer group `chat-activity-ws-group`: сначала сохраняет событие в `activity_schema.activities` (с идемпотентностью по `event_id`), затем рассылает его подключённым по WebSocket клиентам для живого обновления Kanban-доски, таймлайна, чатов и `@упоминаний`.

---

## 6. Стек зависимостей и инфраструктура (`docker-compose.yml`)

### Backend (`requirements.txt` — как в Task-Tracker)

- `fastapi`, `uvicorn[standard]`
- `asyncpg`, `databases` (инициализация таблиц через `schema.sql` при старте сервисов)
- `aiokafka`
- `bcrypt`, `python-jose[cryptography]`, `python-dotenv`

### Контейнеры в `docker-compose.yml` для установки у клиента

1. `postgres` (`postgres:16-alpine`, volume `pgdata`, healthcheck `pg_isready`)
2. `kafka` (`apache/kafka` или `confluentinc/cp-kafka` в режиме **KRaft** — без отдельного контейнера Zookeeper, меньше потребление RAM и быстрее старт на сервере клиента)
3. `auth-service` (`uvicorn microservices.auth_service.main:app --host 0.0.0.0 --port 8000`)
4. `contacts-service` (`uvicorn microservices.contacts_service.main:app --host 0.0.0.0 --port 8000`)
5. `deals-service` (`uvicorn microservices.deals_service.main:app --host 0.0.0.0 --port 8000`)
6. `chat-activity-ws-service` (`uvicorn microservices.chat_activity_ws_service.main:app --host 0.0.0.0 --port 8000`)
7. `gateway` (`nginx:stable-alpine` с `microservices/gateway/nginx.conf`)
8. `frontend` (сборка React/Vite + `nginx:stable-alpine`, проксирующий `/api` и `/ws` в `gateway`)

> [!IMPORTANT]
> **Практическое улучшение по сравнению с Task-Tracker:** в `Task-Tracker` запуск сервисов опирается только на `depends_on` без `condition: service_healthy`, из-за чего `chat_ws_service` вынужден делать `sleep(5)` до старта Kafka. Для CRM рекомендуется добавить `healthcheck` на `postgres` и `kafka` и использовать `depends_on: { condition: service_healthy }` в `docker-compose.yml` — это делает разворачивание на сервере клиента полностью предсказуемым.

---

## 7. Безопасность и встроенные элементы защиты

Защита встраивается по слоям — от периметра до фронтенда:

| Слой | Где встраивается | Меры защиты |
| :--- | :--- | :--- |
| **Периметр и Docker** | `docker-compose.yml`, `Dockerfile`, хост клиента | Наружу открыты только `80/443`; `5432` (Postgres), `9092` (Kafka) и `8000` (микросервисы) закрыты во внутренней сети `crm_network`; обязательный HTTPS (TLS); запуск Python-контейнеров от непривилегированного `appuser`; отсутствие dev-заглушек секретов (сервис падает при отсутствии `JWT_SECRET_KEY` / `PASSWORD_PEPPER`) |
| **API Gateway** | `gateway/nginx.conf`, `frontend/nginx.conf` | `limit_req_zone` на `/api/auth/login` (защита от брутфорса), `client_max_body_size`, security-заголовки (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, CSP), скрытие `/docs` и `/openapi.json` в продакшене |
| **Auth и сессии** | `auth_service`, `microservices/shared/` | `bcrypt` (cost >= 12) + `PASSWORD_PEPPER`; жёсткая проверка `algorithms=[JWT_ALGORITHM]`; `access_token` + `refresh_token` в `HttpOnly; Secure; SameSite=Lax` cookie; поле `token_version` в `users` для мгновенной блокировки при увольнении; временная блокировка по `email` после серии неудачных входов; безопасный bootstrap первого админа из `.env` |
| **Микросервисы API** | `deals_service`, `contacts_service`, `chat_activity_ws_service` | Проверка JWT (`Depends(get_current_user)`) в каждом сервисе; явный `ALLOWED_ORIGINS` вместо `allow_origins=["*"]`; строгие Pydantic DTO без утечки лишних полей; проверка прав доступа к объекту (защита от IDOR); анти-экспорт (жёсткий `limit <= 100`, rate-limit и аудит массовых выборок контактов/сделок) |
| **WebSocket и Kafka** | `chat_activity_ws_service` | Обязательная аутентификация `/ws` при handshake (`HttpOnly` cookie или одноразовый WS-ticket); адресная рассылка по комнатам (`chat_id` / `user_id`) вместо общего `broadcast`; валидация JSON-схемы событий в Kafka Consumer |
| **PostgreSQL** | `schema.sql`, SQL-запросы | Только параметризованные запросы (`:param`); белый список полей для динамической сортировки (`ORDER BY`); отдельные DB-роли для `auth_schema`, `contacts_schema`, `deals_schema`, `activity_schema`; аудит критических действий; шифрованные бэкапы (`pg_dump`) с `chmod 600` |
| **Файлы и аватарки** | Сервис загрузки / Nginx | Белый список расширений (без `.svg` и `.html` во избежание Stored XSS), проверка magic bytes, переименование в `UUID`, отдача с `Content-Disposition: attachment` |
| **Frontend** | `frontend/src/` (React JSX) | Запрет `dangerouslySetInnerHTML`, безопасный рендер `@упоминаний` и ссылок (только `http://`/`https://`), хранение `access_token` в памяти вместо `localStorage` |

### Меры на вырост (после MVP)

- Ограничение доступа к self-hosted CRM по корпоративному VPN или IP-белому списку в Nginx;
- 2FA (TOTP) для администраторов и руководителей;
- Row-level RBAC (менеджер видит только свои сделки и контакты).
