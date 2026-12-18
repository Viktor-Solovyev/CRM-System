CREATE SCHEMA IF NOT EXISTS auth_schema;

CREATE TABLE IF NOT EXISTS auth_schema.users (
    user_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) NOT NULL UNIQUE,
    full_name VARCHAR(200) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    avatar TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    token_version INT NOT NULL DEFAULT 1,
    failed_login_attempts INT NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE auth_schema.users ADD COLUMN IF NOT EXISTS birth_date DATE;
ALTER TABLE auth_schema.users ADD COLUMN IF NOT EXISTS position VARCHAR(120) NOT NULL DEFAULT '';
ALTER TABLE auth_schema.users ADD COLUMN IF NOT EXISTS work_phone VARCHAR(40) NOT NULL DEFAULT '';
ALTER TABLE auth_schema.users ADD COLUMN IF NOT EXISTS about VARCHAR(1000) NOT NULL DEFAULT '';
ALTER TABLE auth_schema.users ADD COLUMN IF NOT EXISTS share_birth_date BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE auth_schema.users ADD COLUMN IF NOT EXISTS profile_data JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE auth_schema.users ADD COLUMN IF NOT EXISTS profile_fields JSONB;
ALTER TABLE auth_schema.users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS auth_schema.departments (
    department_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(150) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    unit_type VARCHAR(20) NOT NULL DEFAULT 'department',
    parent_id UUID REFERENCES auth_schema.departments(department_id) ON DELETE SET NULL,
    head_user_id UUID REFERENCES auth_schema.users(user_id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE auth_schema.departments ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
ALTER TABLE auth_schema.departments ADD COLUMN IF NOT EXISTS unit_type VARCHAR(20) NOT NULL DEFAULT 'department';

CREATE TABLE IF NOT EXISTS auth_schema.company_settings (
    id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    director_user_id UUID REFERENCES auth_schema.users(user_id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_schema.roles (
    role_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(120) NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_schema.user_departments (
    user_id UUID NOT NULL REFERENCES auth_schema.users(user_id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES auth_schema.departments(department_id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, department_id)
);

CREATE TABLE IF NOT EXISTS auth_schema.user_roles (
    user_id UUID NOT NULL REFERENCES auth_schema.users(user_id) ON DELETE CASCADE,
    role_id UUID NOT NULL REFERENCES auth_schema.roles(role_id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, role_id)
);

CREATE TABLE IF NOT EXISTS auth_schema.department_roles (
    department_id UUID NOT NULL REFERENCES auth_schema.departments(department_id) ON DELETE CASCADE,
    role_id UUID NOT NULL REFERENCES auth_schema.roles(role_id) ON DELETE CASCADE,
    PRIMARY KEY (department_id, role_id)
);

CREATE TABLE IF NOT EXISTS auth_schema.invites (
    invite_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token VARCHAR(128) NOT NULL UNIQUE,
    email VARCHAR(255) NOT NULL,
    full_name VARCHAR(200) NOT NULL DEFAULT '',
    role_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    department_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by UUID REFERENCES auth_schema.users(user_id) ON DELETE SET NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    accepted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_schema.outbox_events (
    event_id UUID PRIMARY KEY,
    topic VARCHAR(120) NOT NULL,
    partition_key VARCHAR(120) NOT NULL DEFAULT '',
    payload JSONB NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    attempts INT NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_at TIMESTAMPTZ
);

-- У приглашения по SMS адрес для входа заполняется при активации.
ALTER TABLE auth_schema.invites ALTER COLUMN email DROP NOT NULL;
ALTER TABLE auth_schema.invites ADD COLUMN IF NOT EXISTS delivery_channel VARCHAR(10) NOT NULL DEFAULT 'link';

CREATE INDEX IF NOT EXISTS idx_auth_users_email_lower ON auth_schema.users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_auth_users_deleted_at ON auth_schema.users (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_auth_invites_token ON auth_schema.invites (token);
CREATE INDEX IF NOT EXISTS idx_auth_outbox_pending ON auth_schema.outbox_events (created_at ASC) WHERE status = 'pending';
