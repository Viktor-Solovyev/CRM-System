CREATE SCHEMA IF NOT EXISTS deals_schema;

CREATE TABLE IF NOT EXISTS deals_schema.pipelines (
    pipeline_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(150) NOT NULL UNIQUE,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS deals_schema.pipeline_stages (
    stage_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pipeline_id UUID NOT NULL REFERENCES deals_schema.pipelines(pipeline_id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    position INT NOT NULL DEFAULT 0,
    color VARCHAR(16) NOT NULL DEFAULT '#2cb98a',
    stage_kind VARCHAR(20) NOT NULL DEFAULT 'normal'
        CHECK (stage_kind IN ('initial', 'normal', 'won', 'lost')),
    is_deletable BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS deals_schema.deals (
    deal_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255) NOT NULL,
    subject VARCHAR(500) NOT NULL DEFAULT '',
    amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    currency VARCHAR(8) NOT NULL DEFAULT 'RUB',
    pipeline_id UUID NOT NULL REFERENCES deals_schema.pipelines(pipeline_id),
    stage_id UUID NOT NULL REFERENCES deals_schema.pipeline_stages(stage_id),
    company_id UUID,
    owner_id UUID NOT NULL,
    contract_url TEXT NOT NULL DEFAULT '',
    deadline_at TIMESTAMPTZ,
    expected_close_date DATE,
    closed_at TIMESTAMPTZ,
    sort_order INT NOT NULL DEFAULT 1000,
    custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS deals_schema.deal_contacts (
    deal_id UUID NOT NULL REFERENCES deals_schema.deals(deal_id) ON DELETE CASCADE,
    contact_id UUID NOT NULL,
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    role_in_deal VARCHAR(100) NOT NULL DEFAULT '',
    PRIMARY KEY (deal_id, contact_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_deal_primary_contact
    ON deals_schema.deal_contacts (deal_id)
    WHERE is_primary = TRUE;

CREATE TABLE IF NOT EXISTS deals_schema.deal_field_preferences (
    user_id UUID PRIMARY KEY,
    visible_fields JSONB NOT NULL DEFAULT '["subject", "amount", "deadline_at", "company_id", "contract_url"]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS deals_schema.processed_events (
    event_id UUID PRIMARY KEY,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_deals_stage_sort ON deals_schema.deals (stage_id, sort_order) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_deals_pipeline ON deals_schema.deals (pipeline_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_deals_owner ON deals_schema.deals (owner_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_deals_title_trgm ON deals_schema.deals USING gin (title gin_trgm_ops);
