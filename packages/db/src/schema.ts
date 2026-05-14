/**
 * vngpu Postgres schema.
 *
 * Conventions:
 *   - All ids are ULID strings (sortable, 26 chars). We don't use UUIDv4 because
 *     the time prefix is useful in logs and shard keys.
 *   - Timestamps are `timestamptz` and always default to `now()`.
 *   - Soft-deletes via `deleted_at`. No row is ever physically removed by the
 *     application; only manual ops + the retention cron may DELETE.
 *   - Money is stored as `bigint` in VND đồng (no fractions exist in VND).
 *   - Token counters are `bigint` because a busy tenant can burn ~10^10 tokens
 *     per month.
 */

import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// ── Enums ─────────────────────────────────────────────────────────────────
export const regionEnum = pgEnum('region', ['hn-vnpt', 'hcm-viettel']);
export const tenantStatusEnum = pgEnum('tenant_status', [
  'active',
  'suspended', // billing problem; auth still works for /v1/usage etc.
  'closed', // tombstoned
]);
export const apiKeyStatusEnum = pgEnum('api_key_status', ['active', 'revoked']);
export const invoiceStatusEnum = pgEnum('invoice_status', [
  'draft',
  'open',
  'paid',
  'void',
  'uncollectible',
]);
export const priorityEnum = pgEnum('priority', ['realtime', 'batch']);

// ── Tenants ───────────────────────────────────────────────────────────────
export const tenants = pgTable(
  'tenants',
  {
    id: text('id').primaryKey(), // ULID
    name: text('name').notNull(),
    /** Vietnamese tax code (MST) — 10 or 13 digits, optional for personal accts */
    taxCode: text('tax_code'),
    /** Billing email; receipts go here */
    billingEmail: text('billing_email').notNull(),
    status: tenantStatusEnum('status').notNull().default('active'),
    /** Prepaid credit balance in VND. Negative = on credit terms (enterprise). */
    creditBalanceVnd: bigint('credit_balance_vnd', { mode: 'bigint' }).notNull().default(0n),
    /** Hard limit; gateway refuses traffic above this in a 24h window. */
    monthlyLimitVnd: bigint('monthly_limit_vnd', { mode: 'bigint' }).notNull().default(0n),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => ({
    statusIdx: index('tenants_status_idx').on(t.status),
  }),
);

// ── Users (dashboard logins) ──────────────────────────────────────────────
export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    email: text('email').notNull(),
    /** Argon2id hash. Never store plaintext. */
    passwordHash: text('password_hash').notNull(),
    /** 'owner' has billing rights; 'member' does not. */
    role: text('role', { enum: ['owner', 'member'] }).notNull().default('member'),
    totpSecret: text('totp_secret'),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    emailIdx: uniqueIndex('users_email_uq').on(t.email),
    tenantIdx: index('users_tenant_idx').on(t.tenantId),
  }),
);

// ── API keys ──────────────────────────────────────────────────────────────
export const apiKeys = pgTable(
  'api_keys',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    /** Short human prefix, e.g. `vng_live_a3f1...` — shown in dashboards. */
    prefix: text('prefix').notNull(),
    /** Argon2id hash of the full key. */
    hash: text('hash').notNull(),
    name: text('name').notNull(),
    status: apiKeyStatusEnum('status').notNull().default('active'),
    /**
     * Optional restriction. If set, this key may only be used against the
     * named region. Power users pin keys to a region to guarantee latency.
     */
    pinRegion: regionEnum('pin_region'),
    /** Per-key RPS cap (0 = inherit tenant default) */
    rpsLimit: integer('rps_limit').notNull().default(0),
    /** Per-key concurrent stream cap (0 = inherit tenant default) */
    concurrencyLimit: integer('concurrency_limit').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => ({
    prefixIdx: uniqueIndex('api_keys_prefix_uq').on(t.prefix),
    tenantIdx: index('api_keys_tenant_idx').on(t.tenantId),
    statusIdx: index('api_keys_status_idx').on(t.status),
  }),
);

// ── Workers (registered GPU nodes) ────────────────────────────────────────
export const workers = pgTable(
  'workers',
  {
    id: text('id').primaryKey(),
    region: regionEnum('region').notNull(),
    /** Internal address the gateway uses (mTLS). */
    address: text('address').notNull(),
    /** Model id the worker is serving right now. */
    model: text('model').notNull(),
    gpuKind: text('gpu_kind').notNull(), // h100, l40s, a100, cpu-stub
    maxBatch: integer('max_batch').notNull().default(32),
    /** Maximum concurrent requests this worker will accept. */
    maxConcurrency: integer('max_concurrency').notNull().default(64),
    /** Last successful heartbeat. Stale > 30s → removed from rotation. */
    lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Draining workers don't get new requests but finish in-flight ones. */
    draining: boolean('draining').notNull().default(false),
    registeredAt: timestamp('registered_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    regionModelIdx: index('workers_region_model_idx').on(t.region, t.model),
    heartbeatIdx: index('workers_heartbeat_idx').on(t.lastHeartbeatAt),
  }),
);

// ── Usage events ──────────────────────────────────────────────────────────
/**
 * One row per completed request. Mirrored to Kafka for the billing service;
 * Postgres is the durable source of truth for dashboards and dispute resolution.
 *
 * This table is the high-volume hot path — kept narrow on purpose. Anything
 * larger (prompts, completions) goes to opt-in tenant-scoped log tables.
 */
export const usageEvents = pgTable(
  'usage_events',
  {
    id: text('id').primaryKey(), // ULID — request id
    tenantId: text('tenant_id').notNull(),
    apiKeyId: text('api_key_id').notNull(),
    workerId: text('worker_id').notNull(),
    region: regionEnum('region').notNull(),
    model: text('model').notNull(),
    priority: priorityEnum('priority').notNull().default('realtime'),

    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    audioMinutes: integer('audio_minutes_x1000').notNull().default(0), // x1000 to stay int

    /** Final billed amount in VND đồng. */
    costVnd: bigint('cost_vnd', { mode: 'bigint' }).notNull(),

    ttftMs: integer('ttft_ms'), // null for non-streaming
    totalMs: integer('total_ms').notNull(),
    statusCode: integer('status_code').notNull(),
    errorCode: text('error_code'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    tenantTimeIdx: index('usage_tenant_time_idx').on(t.tenantId, t.createdAt),
    keyTimeIdx: index('usage_key_time_idx').on(t.apiKeyId, t.createdAt),
    // BRIN would be ideal here for time-series scans; Drizzle can't express
    // it yet, so we add it in a follow-up migration.
  }),
);

// ── Invoices ──────────────────────────────────────────────────────────────
export const invoices = pgTable(
  'invoices',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    /** Human-readable number, e.g. VNGPU-2026-05-000123 */
    number: text('number').notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    subtotalVnd: bigint('subtotal_vnd', { mode: 'bigint' }).notNull(),
    vatVnd: bigint('vat_vnd', { mode: 'bigint' }).notNull(),
    totalVnd: bigint('total_vnd', { mode: 'bigint' }).notNull(),
    status: invoiceStatusEnum('status').notNull().default('draft'),
    /** Per-model line items, computed from usage_events aggregated by model. */
    lineItems: jsonb('line_items').notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    numberIdx: uniqueIndex('invoices_number_uq').on(t.number),
    tenantPeriodIdx: index('invoices_tenant_period_idx').on(t.tenantId, t.periodStart),
  }),
);

// ── Audit log ─────────────────────────────────────────────────────────────
export const auditLog = pgTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id'),
    userId: text('user_id'),
    action: text('action').notNull(), // 'api_key.create', 'invoice.pay', ...
    target: text('target'),
    metadata: jsonb('metadata'),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    tenantIdx: index('audit_tenant_idx').on(t.tenantId, t.createdAt),
  }),
);
