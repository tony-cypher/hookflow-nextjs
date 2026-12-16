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
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/*
 * Tenancy: every tenant-owned table carries organization_id, and foreign keys between those
 * tables include it. Postgres therefore rejects a row that points at another tenant's data,
 * even if application code gets it wrong.
 */

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

// Version 7 UUIDs sort by creation time, which keeps inserts at the end of each index.
const id = () =>
  uuid()
    .primaryKey()
    .default(sql`uuidv7()`);
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const provider = pgEnum('provider', ['paystack', 'stripe', 'generic']);

export const deliveryStatus = pgEnum('delivery_status', [
  'pending',
  'delivering',
  'retrying',
  'delivered',
  'dead',
]);

export const deliveryTrigger = pgEnum('delivery_trigger', ['ingest', 'replay']);

export const organizations = pgTable('organizations', {
  id: id(),
  name: text().notNull(),
  slug: text().notNull().unique('organizations_slug_key'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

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
    unique('projects_org_id_key').on(t.organizationId, t.id),
    unique('projects_org_slug_key').on(t.organizationId, t.slug),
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
    enabled: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('sources_org_id_key').on(t.organizationId, t.id),
    index('sources_project_idx').on(t.organizationId, t.projectId),
    foreignKey({
      name: 'sources_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete('cascade'),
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
    enabled: boolean().notNull().default(true),
    maxAttempts: integer().notNull().default(8),
    timeoutMs: integer().notNull().default(10_000),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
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
    /** Provider's event id, or a hash of the body when it sends none. */
    idempotencyKey: text().notNull(),
    eventType: text(),
    headers: jsonb().$type<Record<string, string>>().notNull(),
    /** The exact bytes received. Re-serialized JSON would not match the provider's signature. */
    body: bytea().notNull(),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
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
    unique('deliveries_org_id_key').on(t.organizationId, t.id),
    uniqueIndex('deliveries_one_per_ingest_key')
      .on(t.eventId, t.destinationId)
      .where(sql`${t.trigger} = 'ingest'`),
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
 * Deliveries waiting to be put on the Redis queue. Written in the same transaction as the event,
 * so a crash or a Redis outage can delay a delivery but never lose it.
 */
export const outbox = pgTable(
  'outbox',
  {
    id: bigint({ mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
    organizationId: uuid().notNull(),
    deliveryId: uuid().notNull(),
    createdAt: createdAt(),
    publishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index('outbox_unpublished_idx')
      .on(t.id)
      .where(sql`${t.publishedAt} is null`),
    index('outbox_delivery_idx').on(t.organizationId, t.deliveryId),
    foreignKey({
      name: 'outbox_delivery_fk',
      columns: [t.organizationId, t.deliveryId],
      foreignColumns: [deliveries.organizationId, deliveries.id],
    }).onDelete('cascade'),
  ],
);
