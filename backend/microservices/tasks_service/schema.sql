CREATE SCHEMA IF NOT EXISTS tasks_schema;

CREATE TABLE IF NOT EXISTS tasks_schema.task_boards (
    board_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(150) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    scope_type VARCHAR(20) NOT NULL DEFAULT 'team'
        CHECK (scope_type IN ('company', 'department', 'team')),
    department_id UUID,
    creator_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tasks_schema.task_board_members (
    board_id UUID NOT NULL REFERENCES tasks_schema.task_boards(board_id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    PRIMARY KEY (board_id, user_id)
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
        CHECK (status IN ('open', 'in_progress', 'done')),
    priority VARCHAR(20) NOT NULL DEFAULT 'Средний',
    deadline_at TIMESTAMPTZ,
    deal_id UUID,
    board_id UUID REFERENCES tasks_schema.task_boards(board_id) ON DELETE SET NULL,
    column_id UUID REFERENCES tasks_schema.task_board_columns(column_id) ON DELETE SET NULL,
    creator_id UUID NOT NULL,
    assignee_user_id UUID,
    assignee_role_id UUID,
    taken_by_user_id UUID,
    sort_order INT NOT NULL DEFAULT 1000,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tasks_schema.processed_events (
    event_id UUID PRIMARY KEY,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tasks_assignee_user ON tasks_schema.tasks (assignee_user_id) WHERE status <> 'done';
CREATE INDEX IF NOT EXISTS idx_tasks_assignee_role ON tasks_schema.tasks (assignee_role_id) WHERE taken_by_user_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_deal ON tasks_schema.tasks (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_board ON tasks_schema.tasks (board_id) WHERE board_id IS NOT NULL;
