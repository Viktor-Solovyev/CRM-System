# CRM-System (Self-Hosted)

Микросервисная CRM-система для развёртывания на сервере компании-клиента (`single-tenant / on-premise`).  
Архитектура построена на стеке **Python (FastAPI) + PostgreSQL + Apache Kafka (KRaft) + Nginx API Gateway + React (JSX + Vite + CSS)** с сохранением подходов проекта `Task-Tracker`.

## Документация проекта

- [Архитектура системы](docs/crm_architecture.md) — микросервисы, изоляция схем PostgreSQL, Kafka-события, Nginx Gateway и встроенные меры безопасности.
- [Спецификация MVP и дорожная карта](docs/crm_mvp_spec.md) — границы MVP (v1.0), дорожная карта v1.5 / v2.0, таблицы БД и экраны интерфейса.

## Микросервисы (планируемая структура)

| Сервис | Схема БД | Назначение |
| :--- | :--- | :--- |
| `auth_service` | `auth_schema` | Аутентификация (JWT + bcrypt/pepper), инвайты, дерево отделов, авторские роли и права доступа |
| `contacts_service` | `contacts_schema` | Клиенты, организации с реквизитами, проверка дублей, обезличивание (152-ФЗ) |
| `deals_service` | `deals_schema` | Воронки, настраиваемые стадии, сделки (Канбан/Список), история, проверка дублей |
| `tasks_service` | `tasks_schema` | Мои задачи, общие доски задач (команды/отделы), назначение задач на роли |
| `chat_activity_ws_service` | `activity_schema` | Лента активности (Kafka Consumer), чаты к сделкам и задачам, `@упоминания`, WebSocket |
| `gateway` | — | Nginx API Gateway (`/api/*`, `/ws`) |
| `frontend` | — | React (JSX) + Vite + CSS + Nginx |
