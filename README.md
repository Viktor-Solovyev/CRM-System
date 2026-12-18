# CRM-System (Self-Hosted)

Микросервисная CRM-система для развёртывания на сервере компании-клиента (`single-tenant / on-premise`).  
Архитектура построена на стеке **Python (FastAPI) + PostgreSQL 16 + Apache Kafka (KRaft) + Nginx API Gateway + React (JSX + Vite + CSS)**.

## Быстрый старт (Docker Compose)

1. Скопируйте файл переменных окружения и задайте секреты и пароли:
   ```bash
   cp .env.example .env
   ```
2. Запустите все 9 контейнеров:
   ```bash
   docker compose up -d --build
   ```
3. Откройте CRM в браузере на `http://localhost` (или на порту `FRONTEND_PORT` из `.env`). При первом запуске создаётся учётная запись администратора из `FIRST_ADMIN_EMAIL` / `FIRST_ADMIN_PASSWORD` и базовая воронка продаж.

## Документация проекта

- [Руководство команды и правила разработки](AGENTS.md)
- [Архитектура системы](docs/crm_architecture.md)
- [Спецификация MVP и дорожная карта](docs/crm_mvp_spec.md)
- [Контракты API и событий Kafka](docs/api_contracts.md)
- [Чек-лист frontend](docs/frontend_todo.md)

## Проверки

Из корня репозитория серверные тесты запускаются командой `python -m pytest -q tests/backend`. Для клиентских проверок выполните в каталоге `frontend/`:

```bash
npm ci
npm run build
npm test
npx playwright install chromium
npm run test:e2e
```

Для [сквозного сценария защиты](AGENTS.md#сценарий-защиты-на-тестовых-данных) запустите отдельный локальный стенд с Docker Compose и тестовыми данными. Задайте `CRM_E2E_URL` с адресом стенда, `CRM_LIVE_ADMIN_EMAIL` и `CRM_LIVE_ADMIN_PASSWORD` с данными его тестового администратора. Выполните `npm run test:e2e -- crm-live.spec.js` в `frontend/`. Тест создаёт собственные записи и проверяет API, Kafka и WebSocket.

## Приглашение сотрудников

В разделе «Компания» откройте «Пригласить сотрудника». Во вкладке «Почта/SMS» выберите канал и укажите рабочий email или телефон. Получатель активирует аккаунт по одноразовой ссылке и получает роль «Базовый доступ». Во вкладке «Ссылка» можно скопировать готовую ссылку или создать новую с выбранными отделами, ролями и сроком действия. Если в приглашении не указан email, сотрудник введёт его при активации.

Для автоматической доставки укажите в `.env` адрес CRM, доступный сотрудникам, в переменной `CRM_PUBLIC_URL`. Для почты задайте `INVITE_SMTP_HOST`, `INVITE_SMTP_FROM` и учётные данные, если их требует почтовый сервер. По умолчанию используется STARTTLS на порту 587. Для почтового сервера с TLS задайте `INVITE_SMTP_SECURITY=tls`. Для SMS задайте `INVITE_SMS_RU_API_ID` и, при необходимости, согласованное имя отправителя через `INVITE_SMS_RU_FROM`. [Документация SMS.RU](https://sms.ru/api/send)

## Структура репозитория

| Компонент | Расположение | Назначение |
| :--- | :--- | :--- |
| `auth_service` | `backend/microservices/auth_service` | Вход (JWT + bcrypt/pepper), инвайты, дерево отделов, роли, деактивация |
| `contacts_service` | `backend/microservices/contacts_service` | Клиенты и организации с реквизитами, дубли, обезличивание по 152-ФЗ |
| `deals_service` | `backend/microservices/deals_service` | Воронки, стадии, сделки (Канбан и Список), сортировка, дубли |
| `tasks_service` | `backend/microservices/tasks_service` | Мои задачи, общие доски, задачи на авторские роли |
| `chat_activity_ws_service` | `backend/microservices/chat_activity_ws_service` | Лента из Kafka, личные и групповые диалоги, чаты сделок и задач, уведомления и WebSocket |
| `gateway` | `gateway/nginx.conf` | Nginx API Gateway (`/api/*`, `/ws`, rate limit на вход) |
| `frontend` | `frontend/` | React 19 (JSX + Vite + CSS, тёмная и светлая темы) + Nginx |
| `tests` | `tests/backend/` | Модульные и структурные тесты на `pytest` |
