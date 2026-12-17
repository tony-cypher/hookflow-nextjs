import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgRole,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizations, users } from './auth-schema.ts';
import { createdAt, id, updatedAt } from './columns.ts';

/*
 * Tenancy: every tenant-owned table carries organization_id, and foreign keys between those
 * tables include it. Postgres therefore rejects a row that points at another tenant's data,
 * even if application code gets it wrong. Row-level security hides other tenants' rows as well.
 */

/** Created by a migration. The API connects as this role, see createAppDb(). */
export const appRole = pgRole('hookflow_app').existing();

/**
 * After a secret is replaced, the old one keeps working until `previousSecretExpiresAt`, so both
 * sides don't have to switch at the same moment.
 */
const previousSecret = () => ({
  /** Encrypted. */
  previousSigningSecret: text(),
  previousSecretExpiresAt: timestamp({ withTimezone: true }),
});

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

/**
 * Limits the API's database role to rows of the organization set by withTenant().
 * With no organization set, the comparison is null and no row matches.
 */
const tenantIsolation = () => {
  const ownRow = sql`organization_id = (select nullif(current_setting('app.organization_id', true), '')::uuid)`;
  return pgPolicy('tenant_isolation', {
    for: 'all',
    to: appRole,
    using: ownRow,
    withCheck: ownRow,
  });
};

export const provider = pgEnum('provider', ['paystack', 'stripe', 'generic']);

export const deliveryStatus = pgEnum('delivery_status', [
  'pending',
  'delivering',
  'retrying',
  'delivered',
  'dead',
]);

export const deliveryTrigger = pgEnum('delivery_trigger', ['ingest', 'replay']);

export const projects = pgTable(
  'projects',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    slug: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    tenantIsolation(),
    unique('projects_org_id_key').on(t.organizationId, t.id),
    unique('projects_org_slug_key').on(t.organizationId, t.slug),
    check('projects_slug_check', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
);

/**
 * Who changed what. The API's role can add rows but not change or remove them, see the migration.
 * Names are copied, so an entry stays readable after the user or the changed thing is deleted.
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    actorId: uuid().references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text().notNull(),
    action: text().notNull(),
    target: text(),
    createdAt: createdAt(),
  },
  (t) => [
    tenantIsolation(),
    index('audit_logs_org_idx').on(t.organizationId, t.id),
    index('audit_logs_actor_idx').on(t.actorId),
  ],
);

export const apiKeyAccess = pgEnum('api_key_access', ['read', 'write']);

/** Lets a customer's own code call the API for one project. */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: id(),
    organizationId: uuid().notNull(),
    projectId: uuid().notNull(),
    name: text().notNull(),
    access: apiKeyAccess().notNull(),
    /** First characters of the key, so people can tell keys apart. */
    prefix: text().notNull(),
    /** SHA-256 of the key. The key itself is shown once and never stored. */
    keyHash: text().notNull().unique('api_keys_hash_key'),
    createdBy: uuid().references(() => users.id, { onDelete: 'set null' }),
    lastUsedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    tenantIsolation(),
    index('api_keys_project_idx').on(t.organizationId, t.projectId),
    index('api_keys_created_by_idx').on(t.createdBy),
    foreignKey({
      name: 'api_keys_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete('cascade'),
  ],
);

/** Where webhooks come in. The ingest token is the unguessable part of the public URL. */
export const sources = pgTable(
  'sources',
  {
    id: id(),
    organizationId: uuid().notNull(),
    projectId: uuid().notNull(),
    name: text().notNull(),
    provider: provider().notNull(),
    ingestToken: text().notNull().unique('sources_ingest_token_key'),
    /** Encrypted. Null until the customer adds it, and every request is rejected until then. */
    signingSecret: text(),
    ...previousSecret(),
    /** Header that carries the signature. Only for generic sources; providers have a fixed one. */
    signatureHeader: text(),
    /** Header that carries a unique event id. Without one, identical bodies count as duplicates. */
    eventIdHeader: text(),
    enabled: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    tenantIsolation(),
    unique('sources_org_id_key').on(t.organizationId, t.id),
    index('sources_project_idx').on(t.organizationId, t.projectId),
    foreignKey({
      name: 'sources_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete('cascade'),
    check(
      'sources_generic_headers_check',
      sql`case when ${t.provider} = 'generic' then ${t.signatureHeader} is not null
        else ${t.signatureHeader} is null and ${t.eventIdHeader} is null end`,
    ),
  ],
);

/** Where a source's events are forwarded. One source can have several destinations. */
export const destinations = pgTable(
  'destinations',
  {
    id: id(),
    organizationId: uuid().notNull(),
    sourceId: uuid().notNull(),
    name: text().notNull(),
    url: text().notNull(),
    /** Encrypted. Signs what HookFlow sends, so the customer's app can check it is genuine. */
    signingSecret: text().notNull(),
    ...previousSecret(),
    enabled: boolean().notNull().default(true),
    maxAttempts: integer().notNull().default(8),
    timeoutMs: integer().notNull().default(10_000),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    tenantIsolation(),
    unique('destinations_org_id_key').on(t.organizationId, t.id),
    index('destinations_source_idx').on(t.organizationId, t.sourceId),
    foreignKey({
      name: 'destinations_source_fk',
      columns: [t.organizationId, t.sourceId],
      foreignColumns: [sources.organizationId, sources.id],
    }).onDelete('cascade'),
    check('destinations_max_attempts_check', sql`${t.maxAttempts} between 1 and 20`),
    check('destinations_timeout_ms_check', sql`${t.timeoutMs} between 1000 and 30000`),
  ],
);

/** A received webhook. Never changed after insert. */
export const events = pgTable(
  'events',
  {
    id: id(),
    organizationId: uuid().notNull(),
    sourceId: uuid().notNull(),
    /** `id:` and the provider's event id, or `sha256:` and a hash of the body. */
    idempotencyKey: text().notNull(),
    eventType: text(),
    headers: jsonb().$type<Record<string, string>>().notNull(),
    /**
     * The exact bytes received, encrypted. Re-serialized JSON would not match the provider's
     * signature.
     */
    body: bytea().notNull(),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    tenantIsolation(),
    unique('events_org_id_key').on(t.organizationId, t.id),
    unique('events_source_idempotency_key').on(t.sourceId, t.idempotencyKey),
    index('events_source_received_idx').on(t.organizationId, t.sourceId, t.receivedAt),
    foreignKey({
      name: 'events_source_fk',
      columns: [t.organizationId, t.sourceId],
      foreignColumns: [sources.organizationId, sources.id],
    }).onDelete('cascade'),
  ],
);

/** One event on its way to one destination. A replay adds a new row and keeps the old one. */
export const deliveries = pgTable(
  'deliveries',
  {
    id: id(),
    organizationId: uuid().notNull(),
    eventId: uuid().notNull(),
    destinationId: uuid().notNull(),
    trigger: deliveryTrigger().notNull().default('ingest'),
    status: deliveryStatus().notNull().default('pending'),
    attemptCount: integer().notNull().default(0),
    nextAttemptAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    tenantIsolation(),
    unique('deliveries_org_id_key').on(t.organizationId, t.id),
    uniqueIndex('deliveries_one_per_ingest_key')
      .on(t.eventId, t.destinationId)
      .where(sql`${t.trigger} = 'ingest'`),
    // Stops a double click on replay from sending an event twice.
    uniqueIndex('deliveries_one_unfinished_key')
      .on(t.eventId, t.destinationId)
      .where(sql`${t.status} not in ('delivered', 'dead')`),
    index('deliveries_event_idx').on(t.organizationId, t.eventId),
    index('deliveries_destination_idx').on(t.organizationId, t.destinationId),
    index('deliveries_status_idx').on(t.organizationId, t.status, t.createdAt),
    foreignKey({
      name: 'deliveries_event_fk',
      columns: [t.organizationId, t.eventId],
      foreignColumns: [events.organizationId, events.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'deliveries_destination_fk',
      columns: [t.organizationId, t.destinationId],
      foreignColumns: [destinations.organizationId, destinations.id],
    }).onDelete('cascade'),
  ],
);

/** One HTTP request made for a delivery. */
export const deliveryAttempts = pgTable(
  'delivery_attempts',
  {
    id: id(),
    organizationId: uuid().notNull(),
    deliveryId: uuid().notNull(),
    attemptNumber: integer().notNull(),
    /** Null when no response arrived, for example on a timeout. */
    statusCode: integer(),
    error: text(),
    responseBody: text(),
    durationMs: integer().notNull(),
    startedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    tenantIsolation(),
    unique('delivery_attempts_number_key').on(t.deliveryId, t.attemptNumber),
    index('delivery_attempts_delivery_idx').on(t.organizationId, t.deliveryId),
    foreignKey({
      name: 'delivery_attempts_delivery_fk',
      columns: [t.organizationId, t.deliveryId],
      foreignColumns: [deliveries.organizationId, deliveries.id],
    }).onDelete('cascade'),
  ],
);

/**
 * Deliveries that still have work to do, one row each. Written in the same transaction as the
 * event, and deleted once the delivery succeeds or is given up.
 *
 * Postgres holds the schedule and Redis only hands out work. A row sent to Redis is leased: if no
 * result arrives before the lease ends, because a worker crashed or Redis lost its data, the row
 * is sent again. So a failure can delay a delivery or repeat it, but not lose it.
 */
export const outbox = pgTable(
  'outbox',
  {
    id: bigint({ mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    organizationId: uuid().notNull(),
    deliveryId: uuid().notNull().unique('outbox_delivery_key'),
    /** Copied from the delivery, to limit how much each destination gets at once. */
    destinationId: uuid().notNull(),
    createdAt: createdAt(),
    /** When to make the next attempt. */
    availableAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Set while a worker has the delivery. Only the holder of the current lease may finish it. */
    leaseId: uuid(),
    publishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    tenantIsolation(),
    index('outbox_due_idx')
      .on(t.destinationId, t.availableAt, t.id)
      .where(sql`${t.publishedAt} is null`),
    index('outbox_leased_idx')
      .on(t.destinationId, t.publishedAt)
      .where(sql`${t.publishedAt} is not null`),
    index('outbox_org_delivery_idx').on(t.organizationId, t.deliveryId),
    foreignKey({
      name: 'outbox_delivery_fk',
      columns: [t.organizationId, t.deliveryId],
      foreignColumns: [deliveries.organizationId, deliveries.id],
    }).onDelete('cascade'),
    check('outbox_lease_check', sql`(${t.leaseId} is null) = (${t.publishedAt} is null)`),
  ],
);
