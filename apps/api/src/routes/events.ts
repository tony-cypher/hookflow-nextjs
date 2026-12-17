import {
  and,
  asc,
  deliveries,
  deliveryAttempts,
  desc,
  destinations,
  eq,
  events,
  exists,
  ilike,
  inArray,
  isNull,
  lt,
  notExists,
  or,
  outbox,
  sources,
  sql,
  withTenant,
  type SQL,
  type Tx,
} from '@hookflow/db';
import type { SecretBox } from '@hookflow/config/secret-box';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireMember, type AccessContext } from '../access.ts';
import { audit } from '../audit.ts';
import { HttpError } from '../errors.ts';

const MAX_SHOWN_BODY_BYTES = 64 * 1024;
/** Per request, so one click cannot hold a transaction open for long. */
const MAX_REPLAYS = 1000;

const projectParams = z.object({ projectId: z.uuid() });
const eventParams = z.object({ eventId: z.uuid() });
const replayBody = z.strictObject({ destinationId: z.uuid() });

const listQuery = z.strictObject({
  status: z.enum(['failed', 'active', 'delivered', 'unsent']).optional(),
  sourceId: z.uuid().optional(),
  /** Part of the event type, HookFlow's event ID, or the provider's event ID. */
  q: z.string().trim().max(255).optional(),
  /** The last event of the previous page. */
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
type ListQuery = z.infer<typeof listQuery>;

/** A replay adds a delivery and keeps the old one, so only the newest one tells the state. */
const isNewest = sql`not exists (
  select 1 from deliveries newer
  where newer.organization_id = ${deliveries.organizationId}
    and newer.event_id = ${deliveries.eventId}
    and newer.destination_id = ${deliveries.destinationId}
    and newer.id > ${deliveries.id})`;

export interface EventContext extends AccessContext {
  secretBox: SecretBox;
  retentionDays: number;
}

export function eventRoutes(app: FastifyInstance, context: EventContext) {
  const { db, secretBox, retentionDays } = context;
  const base = '/api/v1/organizations/:organizationId';

  app.get(`${base}/projects/:projectId/events`, async (request) => {
    const { organizationId } = await requireMember(context, request, 'events:read');
    const { projectId } = projectParams.parse(request.params);
    const query = listQuery.parse(request.query);
    return withTenant(db, organizationId, async (tx) => {
      // One more than asked for, to know whether there is a next page.
      const rows = await findEvents(tx, organizationId, projectId, query);
      const page = rows.slice(0, query.limit);
      const states = await newestDeliveries(
        tx,
        organizationId,
        page.map((event) => event.id),
      );
      return {
        events: page.map((event) => ({
          ...event,
          deliveries: states.filter((delivery) => delivery.eventId === event.id),
        })),
        nextBefore: rows.length > query.limit ? page.at(-1)?.id : null,
        failedDeliveries: await countFailed(tx, organizationId, projectId),
        retentionDays,
      };
    });
  });

  app.get(`${base}/events/:eventId`, async (request) => {
    const { organizationId } = await requireMember(context, request, 'events:read');
    const { eventId } = eventParams.parse(request.params);
    return withTenant(db, organizationId, async (tx) => {
      const [event] = await tx
        .select({
          id: events.id,
          eventType: events.eventType,
          receivedAt: events.receivedAt,
          headers: events.headers,
          encryptedBody: events.body,
          source: { id: sources.id, name: sources.name, projectId: sources.projectId },
        })
        .from(events)
        .innerJoin(sources, eq(sources.id, events.sourceId))
        .where(eq(events.id, eventId));
      if (!event) throw new HttpError(404, 'Event not found');

      const { encryptedBody, ...details } = event;
      const body = secretBox.decryptBytes(encryptedBody, organizationId);
      const targets = await tx
        .select({
          id: destinations.id,
          name: destinations.name,
          url: destinations.url,
          enabled: destinations.enabled,
        })
        .from(destinations)
        .where(eq(destinations.sourceId, event.source.id))
        .orderBy(asc(destinations.createdAt));
      const sent = await tx
        .select()
        .from(deliveries)
        .where(and(eq(deliveries.organizationId, organizationId), eq(deliveries.eventId, eventId)))
        .orderBy(desc(deliveries.id));
      const attempts = await tx
        .select()
        .from(deliveryAttempts)
        .where(
          and(
            eq(deliveryAttempts.organizationId, organizationId),
            inArray(
              deliveryAttempts.deliveryId,
              sent.map((delivery) => delivery.id),
            ),
          ),
        )
        .orderBy(desc(deliveryAttempts.attemptNumber));

      return {
        ...details,
        /** Null when the body is not text. */
        body: asText(body.subarray(0, MAX_SHOWN_BODY_BYTES)),
        bodyBytes: body.length,
        destinations: targets.map((destination) => ({
          ...destination,
          deliveries: sent
            .filter((delivery) => delivery.destinationId === destination.id)
            .map(({ id, trigger, status, attemptCount, nextAttemptAt, createdAt }) => ({
              id,
              trigger,
              status,
              attemptCount,
              nextAttemptAt,
              createdAt,
              attempts: attempts
                .filter((attempt) => attempt.deliveryId === id)
                .map(
                  ({ attemptNumber, statusCode, error, responseBody, durationMs, startedAt }) => ({
                    attemptNumber,
                    statusCode,
                    error,
                    responseBody,
                    durationMs,
                    startedAt,
                  }),
                ),
            })),
        })),
      };
    });
  });

  /** Sends one event to one destination again, or right away if a retry is still planned. */
  app.post(`${base}/events/:eventId/replay`, async (request, reply) => {
    const actor = await requireMember(context, request, 'events:replay');
    const { organizationId } = actor;
    const { eventId } = eventParams.parse(request.params);
    const { destinationId } = replayBody.parse(request.body);
    await withTenant(db, organizationId, async (tx) => {
      const [target] = await tx
        .select({ enabled: destinations.enabled, name: destinations.name })
        .from(events)
        .innerJoin(destinations, eq(destinations.sourceId, events.sourceId))
        .where(and(eq(events.id, eventId), eq(destinations.id, destinationId)));
      if (!target) throw new HttpError(404, 'Event or destination not found');
      if (!target.enabled) throw new HttpError(409, 'Resume this destination first');
      await audit(tx, actor, 'event.replayed', `${eventId} to ${target.name}`);

      // An index allows one unfinished delivery per event and destination, so this adds nothing
      // if one is still under way, even when two people press the button at the same moment.
      const [created] = await tx
        .insert(deliveries)
        .values({ organizationId, eventId, destinationId, trigger: 'replay' })
        .onConflictDoNothing()
        .returning({ id: deliveries.id });
      if (created) {
        await tx.insert(outbox).values({ organizationId, deliveryId: created.id, destinationId });
      } else if (!(await sendNow(tx, eventId, destinationId))) {
        throw new HttpError(409, 'This event is already being sent');
      }
    });
    return reply.code(202).send({ queued: 1 });
  });

  /** Sends everything in the dead letter queue again, except to paused destinations. */
  app.post(`${base}/projects/:projectId/replay-failed`, async (request, reply) => {
    const actor = await requireMember(context, request, 'events:replay');
    const { organizationId } = actor;
    const { projectId } = projectParams.parse(request.params);
    const queued = await withTenant(db, organizationId, async (tx) => {
      const failed = await tx
        .select({ eventId: deliveries.eventId, destinationId: deliveries.destinationId })
        .from(deliveries)
        .innerJoin(destinations, eq(destinations.id, deliveries.destinationId))
        .innerJoin(sources, eq(sources.id, destinations.sourceId))
        .where(and(isFailedIn(organizationId, projectId), eq(destinations.enabled, true)))
        .orderBy(asc(deliveries.id))
        .limit(MAX_REPLAYS);
      if (failed.length === 0) return 0;
      const created = await tx
        .insert(deliveries)
        .values(failed.map((row) => ({ organizationId, trigger: 'replay' as const, ...row })))
        .onConflictDoNothing()
        .returning({ deliveryId: deliveries.id, destinationId: deliveries.destinationId });
      if (created.length > 0) {
        await tx.insert(outbox).values(created.map((row) => ({ organizationId, ...row })));
        await audit(tx, actor, 'failed_events.replayed', `Deliveries: ${created.length}`);
      }
      return created.length;
    });
    return reply.code(202).send({ queued });
  });
}

const isFailedIn = (organizationId: string, projectId: string) =>
  and(
    eq(deliveries.organizationId, organizationId),
    eq(deliveries.status, 'dead'),
    eq(sources.projectId, projectId),
    isNewest,
  );

/** How many deliveries are in the dead letter queue, and how many of them can be sent again. */
async function countFailed(tx: Tx, organizationId: string, projectId: string) {
  const [row] = await tx
    .select({
      total: sql<number>`count(*)::int`,
      replayable: sql<number>`(count(*) filter (where ${destinations.enabled}))::int`,
    })
    .from(deliveries)
    .innerJoin(destinations, eq(destinations.id, deliveries.destinationId))
    .innerJoin(sources, eq(sources.id, destinations.sourceId))
    .where(isFailedIn(organizationId, projectId));
  return row;
}

/** Brings a planned retry forward. Returns false if a worker already has the delivery. */
async function sendNow(tx: Tx, eventId: string, destinationId: string): Promise<boolean> {
  const waiting = tx
    .select({ id: deliveries.id })
    .from(deliveries)
    .where(and(eq(deliveries.eventId, eventId), eq(deliveries.destinationId, destinationId)));
  const moved = await tx
    .update(outbox)
    .set({ availableAt: sql`now()` })
    .where(and(inArray(outbox.deliveryId, waiting), isNull(outbox.leaseId)))
    .returning({ deliveryId: outbox.deliveryId });
  const ids = moved.map((row) => row.deliveryId);
  await tx
    .update(deliveries)
    .set({ status: 'pending', nextAttemptAt: null })
    .where(and(inArray(deliveries.id, ids), eq(deliveries.status, 'retrying')));
  return moved.length > 0;
}

function findEvents(tx: Tx, organizationId: string, projectId: string, query: ListQuery) {
  const { status, sourceId, q, before, limit } = query;
  return tx
    .select({
      id: events.id,
      eventType: events.eventType,
      receivedAt: events.receivedAt,
      source: { id: sources.id, name: sources.name },
    })
    .from(events)
    .innerJoin(sources, eq(sources.id, events.sourceId))
    .where(
      and(
        eq(events.organizationId, organizationId),
        eq(sources.projectId, projectId),
        sourceId ? eq(events.sourceId, sourceId) : undefined,
        before ? lt(events.id, before) : undefined,
        q ? matches(q) : undefined,
        status ? hasStatus(tx, status) : undefined,
      ),
    )
    .orderBy(desc(events.id)) // Version 7 UUIDs sort by time.
    .limit(limit + 1);
}

function matches(q: string) {
  if (z.uuid().safeParse(q).success) return eq(events.id, q);
  const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  return or(ilike(events.eventType, pattern), eq(events.idempotencyKey, `id:${q}`));
}

const statusGroups = {
  failed: ['dead'],
  active: ['pending', 'delivering', 'retrying'],
  delivered: ['delivered'],
} as const;

/** Matches when at least one destination is in this state. */
function hasStatus(tx: Tx, status: NonNullable<ListQuery['status']>) {
  const ofEvent = and(
    eq(deliveries.organizationId, events.organizationId),
    eq(deliveries.eventId, events.id),
  );
  const any = (condition?: SQL) =>
    tx.select({ id: deliveries.id }).from(deliveries).where(and(ofEvent, condition));
  if (status === 'unsent') return notExists(any());
  return exists(any(and(inArray(deliveries.status, statusGroups[status]), isNewest)));
}

/** The newest delivery to each destination, with the result of its latest finished attempt. */
function newestDeliveries(tx: Tx, organizationId: string, eventIds: string[]) {
  return tx
    .select({
      id: deliveries.id,
      eventId: deliveries.eventId,
      destination: destinations.name,
      status: deliveries.status,
      attemptCount: deliveries.attemptCount,
      nextAttemptAt: deliveries.nextAttemptAt,
      statusCode: deliveryAttempts.statusCode,
      error: deliveryAttempts.error,
    })
    .from(deliveries)
    .innerJoin(destinations, eq(destinations.id, deliveries.destinationId))
    .leftJoin(
      deliveryAttempts,
      and(
        eq(deliveryAttempts.deliveryId, deliveries.id),
        eq(deliveryAttempts.attemptNumber, deliveries.attemptCount),
      ),
    )
    .where(
      and(
        eq(deliveries.organizationId, organizationId),
        inArray(deliveries.eventId, eventIds),
        isNewest,
      ),
    )
    .orderBy(asc(destinations.createdAt));
}

function asText(bytes: Buffer): string | null {
  try {
    // `stream` ignores a character that was cut in half at the end.
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true });
  } catch {
    return null;
  }
}
