-- Инициализация расширений и изолированных схем для микросервисов CRM
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE SCHEMA IF NOT EXISTS auth_schema;
CREATE SCHEMA IF NOT EXISTS contacts_schema;
CREATE SCHEMA IF NOT EXISTS deals_schema;
CREATE SCHEMA IF NOT EXISTS tasks_schema;
CREATE SCHEMA IF NOT EXISTS activity_schema;
