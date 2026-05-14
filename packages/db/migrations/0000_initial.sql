-- Generated initial migration. In a fresh checkout this is the schema you get.
-- Subsequent changes go through `pnpm db:generate` which diffs schema.ts.

DO $$ BEGIN
  CREATE TYPE region AS ENUM ('hn-vnpt', 'hcm-viettel');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE tenant_status AS ENUM ('active', 'suspended', 'closed');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE api_key_status AS ENUM ('active', 'revoked');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE invoice_status AS ENUM ('draft', 'open', 'paid', 'void', 'uncollectible');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE priority AS ENUM ('realtime', 'batch');
EXCEPTION WHEN duplicate_object THEN null; END $$;

CREATE TABLE IF NOT EXISTS tenants (
  id                   text PRIMARY KEY,
  name                 text NOT NULL,
  tax_code             text,
  billing_email        text NOT NULL,
  status               tenant_status NOT NULL DEFAULT 'active',
  credit_balance_vnd   bigint NOT NULL DEFAULT 0,
  monthly_limit_vnd    bigint NOT NULL DEFAULT 0,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  deleted_at           timestamptz
);
CREATE INDEX IF NOT EXISTS tenants_status_idx ON tenants (status);

CREATE TABLE IF NOT EXISTS users (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  email         text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  totp_secret   text,
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON users (email);
CREATE INDEX IF NOT EXISTS users_tenant_idx ON users (tenant_id);

CREATE TABLE IF NOT EXISTS api_keys (
  id                text PRIMARY KEY,
  tenant_id         text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  prefix            text NOT NULL,
  hash              text NOT NULL,
  name              text NOT NULL,
  status            api_key_status NOT NULL DEFAULT 'active',
  pin_region        region,
  rps_limit         integer NOT NULL DEFAULT 0,
  concurrency_limit integer NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  last_used_at      timestamptz,
  revoked_at        timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS api_keys_prefix_uq ON api_keys (prefix);
CREATE INDEX IF NOT EXISTS api_keys_tenant_idx ON api_keys (tenant_id);
CREATE INDEX IF NOT EXISTS api_keys_status_idx ON api_keys (status);

CREATE TABLE IF NOT EXISTS workers (
  id                 text PRIMARY KEY,
  region             region NOT NULL,
  address            text NOT NULL,
  model              text NOT NULL,
  gpu_kind           text NOT NULL,
  max_batch          integer NOT NULL DEFAULT 32,
  max_concurrency    integer NOT NULL DEFAULT 64,
  last_heartbeat_at  timestamptz NOT NULL DEFAULT now(),
  draining           boolean NOT NULL DEFAULT false,
  registered_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workers_region_model_idx ON workers (region, model);
CREATE INDEX IF NOT EXISTS workers_heartbeat_idx ON workers (last_heartbeat_at);

CREATE TABLE IF NOT EXISTS usage_events (
  id                    text PRIMARY KEY,
  tenant_id             text NOT NULL,
  api_key_id            text NOT NULL,
  worker_id             text NOT NULL,
  region                region NOT NULL,
  model                 text NOT NULL,
  priority              priority NOT NULL DEFAULT 'realtime',
  input_tokens          integer NOT NULL,
  output_tokens         integer NOT NULL,
  audio_minutes_x1000   integer NOT NULL DEFAULT 0,
  cost_vnd              bigint NOT NULL,
  ttft_ms               integer,
  total_ms              integer NOT NULL,
  status_code           integer NOT NULL,
  error_code            text,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS usage_tenant_time_idx ON usage_events (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS usage_key_time_idx ON usage_events (api_key_id, created_at);
-- BRIN for the time column makes the bulk monthly invoice scan ~10× cheaper.
CREATE INDEX IF NOT EXISTS usage_created_brin ON usage_events USING BRIN (created_at);

CREATE TABLE IF NOT EXISTS invoices (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  number        text NOT NULL,
  period_start  timestamptz NOT NULL,
  period_end    timestamptz NOT NULL,
  subtotal_vnd  bigint NOT NULL,
  vat_vnd       bigint NOT NULL,
  total_vnd     bigint NOT NULL,
  status        invoice_status NOT NULL DEFAULT 'draft',
  line_items    jsonb NOT NULL,
  paid_at       timestamptz,
  issued_at     timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_number_uq ON invoices (number);
CREATE INDEX IF NOT EXISTS invoices_tenant_period_idx ON invoices (tenant_id, period_start);

CREATE TABLE IF NOT EXISTS audit_log (
  id          text PRIMARY KEY,
  tenant_id   text,
  user_id     text,
  action      text NOT NULL,
  target      text,
  metadata    jsonb,
  ip_address  text,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_tenant_idx ON audit_log (tenant_id, created_at);
