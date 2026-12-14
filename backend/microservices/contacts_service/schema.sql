CREATE SCHEMA IF NOT EXISTS contacts_schema;

CREATE TABLE IF NOT EXISTS contacts_schema.companies (
    company_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    inn VARCHAR(20) NOT NULL DEFAULT '',
    kpp VARCHAR(20) NOT NULL DEFAULT '',
    ogrn VARCHAR(20) NOT NULL DEFAULT '',
    legal_address TEXT NOT NULL DEFAULT '',
    actual_address TEXT NOT NULL DEFAULT '',
    bik VARCHAR(20) NOT NULL DEFAULT '',
    bank_account VARCHAR(40) NOT NULL DEFAULT '',
    corr_account VARCHAR(40) NOT NULL DEFAULT '',
    signatory_name VARCHAR(200) NOT NULL DEFAULT '',
    signatory_basis VARCHAR(200) NOT NULL DEFAULT '',
    phone VARCHAR(40) NOT NULL DEFAULT '',
    email VARCHAR(255) NOT NULL DEFAULT '',
    website VARCHAR(255) NOT NULL DEFAULT '',
    industry VARCHAR(150) NOT NULL DEFAULT '',
    owner_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS contacts_schema.contacts (
    contact_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID REFERENCES contacts_schema.companies(company_id) ON DELETE SET NULL,
    first_name VARCHAR(120) NOT NULL,
    last_name VARCHAR(120) NOT NULL DEFAULT '',
    middle_name VARCHAR(120) NOT NULL DEFAULT '',
    position VARCHAR(150) NOT NULL DEFAULT '',
    phone VARCHAR(40) NOT NULL DEFAULT '',
    extra_phone VARCHAR(40) NOT NULL DEFAULT '',
    email VARCHAR(255) NOT NULL DEFAULT '',
    messenger VARCHAR(150) NOT NULL DEFAULT '',
    source VARCHAR(150) NOT NULL DEFAULT '',
    comment TEXT NOT NULL DEFAULT '',
    pdn_consent BOOLEAN NOT NULL DEFAULT FALSE,
    pdn_consent_date TIMESTAMPTZ,
    is_anonymized BOOLEAN NOT NULL DEFAULT FALSE,
    owner_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_companies_name_trgm ON contacts_schema.companies USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_companies_inn ON contacts_schema.companies (inn) WHERE deleted_at IS NULL AND inn <> '';
CREATE INDEX IF NOT EXISTS idx_contacts_phone ON contacts_schema.contacts (phone) WHERE deleted_at IS NULL AND phone <> '';
CREATE INDEX IF NOT EXISTS idx_contacts_email_lower ON contacts_schema.contacts (LOWER(email)) WHERE deleted_at IS NULL AND email <> '';
CREATE INDEX IF NOT EXISTS idx_contacts_name_trgm ON contacts_schema.contacts USING gin ((first_name || ' ' || last_name) gin_trgm_ops);
