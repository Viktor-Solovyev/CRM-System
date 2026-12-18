CREATE SCHEMA IF NOT EXISTS tasks_schema;

CREATE TABLE IF NOT EXISTS tasks_schema.task_boards (
    board_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(150) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    scope_type VARCHAR(20) NOT NULL DEFAULT 'team'
        CHECK (scope_type IN ('company', 'department', 'team')),
    visibility VARCHAR(20) NOT NULL DEFAULT 'public'
        CHECK (visibility IN ('public', 'private')),
    accent_color VARCHAR(20) NOT NULL DEFAULT '#2563eb',
    department_id UUID,
    creator_id UUID NOT NULL,
    preview_svg TEXT NOT NULL DEFAULT '',
    preview_dirty BOOLEAN NOT NULL DEFAULT TRUE,
    preview_updated_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE tasks_schema.task_boards ADD COLUMN IF NOT EXISTS visibility VARCHAR(20) NOT NULL DEFAULT 'public';
ALTER TABLE tasks_schema.task_boards ADD COLUMN IF NOT EXISTS accent_color VARCHAR(20) NOT NULL DEFAULT '#2563eb';
ALTER TABLE tasks_schema.task_boards ADD COLUMN IF NOT EXISTS preview_svg TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks_schema.task_boards ADD COLUMN IF NOT EXISTS preview_dirty BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE tasks_schema.task_boards ADD COLUMN IF NOT EXISTS preview_updated_at TIMESTAMPTZ;
ALTER TABLE tasks_schema.task_boards DROP CONSTRAINT IF EXISTS task_boards_visibility_check;
ALTER TABLE tasks_schema.task_boards ADD CONSTRAINT task_boards_visibility_check CHECK (visibility IN ('public', 'private'));

CREATE TABLE IF NOT EXISTS tasks_schema.task_board_members (
    board_id UUID NOT NULL REFERENCES tasks_schema.task_boards(board_id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    board_role VARCHAR(20) NOT NULL DEFAULT 'member'
        CHECK (board_role IN ('owner', 'editor', 'member')),
    PRIMARY KEY (board_id, user_id)
);

ALTER TABLE tasks_schema.task_board_members ADD COLUMN IF NOT EXISTS board_role VARCHAR(20) NOT NULL DEFAULT 'member';
ALTER TABLE tasks_schema.task_board_members DROP CONSTRAINT IF EXISTS task_board_members_board_role_check;
ALTER TABLE tasks_schema.task_board_members ADD CONSTRAINT task_board_members_board_role_check CHECK (board_role IN ('owner', 'editor', 'member'));

UPDATE tasks_schema.task_board_members m
SET board_role = 'owner'
FROM tasks_schema.task_boards b
WHERE m.board_id = b.board_id AND m.user_id = b.creator_id AND m.board_role <> 'owner';

CREATE TABLE IF NOT EXISTS tasks_schema.task_board_invites (
    invite_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id UUID NOT NULL REFERENCES tasks_schema.task_boards(board_id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    invited_by UUID NOT NULL,
    board_role VARCHAR(20) NOT NULL DEFAULT 'member'
        CHECK (board_role IN ('owner', 'editor', 'member')),
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'accepted', 'declined')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (board_id, user_id)
);

CREATE TABLE IF NOT EXISTS tasks_schema.task_board_columns (
    column_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id UUID NOT NULL REFERENCES tasks_schema.task_boards(board_id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    position INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tasks_schema.tasks (
    task_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'in_progress', 'review', 'done')),
    priority VARCHAR(20) NOT NULL DEFAULT 'Средний',
    deadline_at TIMESTAMPTZ,
    deal_id UUID,
    board_id UUID REFERENCES tasks_schema.task_boards(board_id) ON DELETE SET NULL,
    column_id UUID REFERENCES tasks_schema.task_board_columns(column_id) ON DELETE SET NULL,
    creator_id UUID NOT NULL,
    assignee_user_id UUID,
    assignee_role_id UUID,
    taken_by_user_id UUID,
    tags JSONB NOT NULL DEFAULT '[]'::jsonb,
    sort_order INT NOT NULL DEFAULT 1000,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE tasks_schema.tasks ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE tasks_schema.tasks DROP CONSTRAINT IF EXISTS tasks_status_check;
ALTER TABLE tasks_schema.tasks ADD CONSTRAINT tasks_status_check CHECK (status IN ('open', 'in_progress', 'review', 'done'));

CREATE TABLE IF NOT EXISTS tasks_schema.task_assignees (
    task_id UUID NOT NULL REFERENCES tasks_schema.tasks(task_id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    is_lead BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (task_id, user_id)
);

INSERT INTO tasks_schema.task_assignees (task_id, user_id, is_lead)
SELECT task_id, COALESCE(taken_by_user_id, assignee_user_id), TRUE
FROM tasks_schema.tasks
WHERE COALESCE(taken_by_user_id, assignee_user_id) IS NOT NULL
ON CONFLICT (task_id, user_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS tasks_schema.processed_events (
    event_id UUID PRIMARY KEY,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tasks_assignee_user ON tasks_schema.tasks (assignee_user_id) WHERE status <> 'done';
CREATE INDEX IF NOT EXISTS idx_tasks_assignee_role ON tasks_schema.tasks (assignee_role_id) WHERE taken_by_user_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_deal ON tasks_schema.tasks (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_board ON tasks_schema.tasks (board_id) WHERE board_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_task_assignees_user ON tasks_schema.task_assignees (user_id, task_id);
CREATE INDEX IF NOT EXISTS idx_task_board_invites_user ON tasks_schema.task_board_invites (user_id, status);
