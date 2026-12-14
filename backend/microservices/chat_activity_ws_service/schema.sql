CREATE SCHEMA IF NOT EXISTS activity_schema;

CREATE TABLE IF NOT EXISTS activity_schema.activities (
    activity_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID UNIQUE,
    entity_type VARCHAR(30) NOT NULL,
    entity_id UUID NOT NULL,
    event_type VARCHAR(80) NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    author_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS activity_schema.chats (
    chat_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    deal_id UUID,
    task_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_chat_owner CHECK (
        (deal_id IS NOT NULL AND task_id IS NULL) OR
        (deal_id IS NULL AND task_id IS NOT NULL)
    )
);

ALTER TABLE activity_schema.chats
    ADD COLUMN IF NOT EXISTS room_kind VARCHAR(12),
    ADD COLUMN IF NOT EXISTS name VARCHAR(120),
    ADD COLUMN IF NOT EXISTS direct_key TEXT;

ALTER TABLE activity_schema.chats
    DROP CONSTRAINT IF EXISTS chk_chat_owner,
    ADD CONSTRAINT chk_chat_owner CHECK (
        (room_kind IS NULL AND name IS NULL AND direct_key IS NULL
            AND ((deal_id IS NOT NULL) <> (task_id IS NOT NULL)))
        OR
        (room_kind IS NOT NULL AND deal_id IS NULL AND task_id IS NULL AND (
            (room_kind = 'direct' AND direct_key IS NOT NULL AND name IS NULL)
            OR (room_kind = 'group' AND direct_key IS NULL AND name IS NOT NULL AND length(btrim(name)) > 0)
        ))
    );

CREATE UNIQUE INDEX IF NOT EXISTS uq_chats_deal ON activity_schema.chats (deal_id) WHERE deal_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_chats_task ON activity_schema.chats (task_id) WHERE task_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_chats_direct ON activity_schema.chats (direct_key);

CREATE TABLE IF NOT EXISTS activity_schema.chat_members (
    chat_id UUID NOT NULL REFERENCES activity_schema.chats(chat_id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    PRIMARY KEY (chat_id, user_id)
);

CREATE TABLE IF NOT EXISTS activity_schema.chat_messages (
    message_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    chat_id UUID NOT NULL REFERENCES activity_schema.chats(chat_id) ON DELETE CASCADE,
    author_id UUID NOT NULL,
    author_name VARCHAR(200) NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    mentions JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS activity_schema.notifications (
    notification_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    kind VARCHAR(50) NOT NULL,
    title VARCHAR(255) NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activities_entity ON activity_schema.activities (entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_chat ON activity_schema.chat_messages (chat_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_chat_members_user ON activity_schema.chat_members (user_id, chat_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON activity_schema.notifications (user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_unread_room
    ON activity_schema.notifications (user_id, (payload ->> 'entity_id'), created_at)
    WHERE kind = 'room_message' AND is_read = FALSE;
