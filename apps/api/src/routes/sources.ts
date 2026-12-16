import { randomBytes } from 'node:crypto';
import { generateSigningSecret, type SecretBox } from '@hookflow/config/secret-box';
import {
  and,
  asc,
  deliveries,
  deliveryAttempts,
  desc,
  destinations,
  eq,
  events,
  inArray,
  sources,
  withTenant,
  type Tx,
} from '@hookflow/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireMember, type AccessContext } from '../access.ts';
import { HttpError, violates } from '../errors.ts';

export interface SourceContext extends AccessContext {
  secretBox: SecretBox;
  ingestUrl: string;
}

const RECENT_EVENTS = 20;

const name = z.string().trim().min(1).max(60);
const headerName = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9-]{1,100}$/, 'Header names can only contain letters, numbers and dashes');

const sourceBody = z.discriminatedUnion('provider', [
  z.strictObject({ provider: z.literal('paystack'), name }),
  z.strictObject({ provider: z.literal('stripe'), name }),
  z.strictObject({
    provider: z.literal('generic'),
    name,
    signatureHeader: headerName,
    eventIdHeader: headerName.optional(),
  }),
]);

const sourceChanges = z.strictObject({
  enabled: z.boolean().optional(),
  signingSecret: z.string().trim().min(8).max(500).optional(),
});

const destinationBody = z.strictObject({
  name,
  // The worker also refuses private addresses, right before each delivery.
  url: z
    .url()
    .max(2000)
    .refine((value) => {
      const { protocol, hostname, username, password } = new URL(value);
      const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
      return (protocol === 'https:' || (protocol === 'http:' && isLocal)) && !username && !password;
    }, 'Use an https:// address without a username or password'),
});

const destinationChanges = z.strictObject({ enabled: z.boolean() });

const projectParams = z.object({ projectId: z.uuid() });
const sourceParams = z.object({ sourceId: z.uuid() });
const destinationParams = z.object({ destinationId: z.uuid() });

const destinationColumns = {
  id: destinations.id,
  name: destinations.name,
  url: destinations.url,
  enabled: destinations.enabled,
};

export function sourceRoutes(app: FastifyInstance, context: SourceContext) {
  const { db, secretBox, ingestUrl } = context;
  const base = '/api/v1/organizations/:organizationId';

  /** What the dashboard may see. The signing secret itself never leaves the API. */
  const present = (source: typeof sources.$inferSelect) => ({
    id: source.id,
    projectId: source.projectId,
    name: source.name,
    provider: source.provider,
    enabled: source.enabled,
    url: `${ingestUrl}/in/${source.ingestToken}`,
    hasSigningSecret: source.signingSecret !== null,
    signatureHeader: source.signatureHeader,
    eventIdHeader: source.eventIdHeader,
  });

  app.get(`${base}/projects/:projectId/sources`, async (request) => {
    const { organizationId } = await requireMember(context, request, 'sources:read');
    const { projectId } = projectParams.parse(request.params);
    const rows = await withTenant(db, organizationId, (tx) =>
      tx
        .select()
        .from(sources)
        .where(eq(sources.projectId, projectId))
        .orderBy(asc(sources.createdAt)),
    );
    return rows.map(present);
  });

  app.post(`${base}/projects/:projectId/sources`, async (request, reply) => {
    const { organizationId } = await requireMember(context, request, 'sources:write');
    const { projectId } = projectParams.parse(request.params);
    const body = sourceBody.parse(request.body);
    const ingestToken = randomBytes(24).toString('base64url');
    try {
      const rows = await withTenant(db, organizationId, (tx) =>
        tx
          .insert(sources)
          .values({ organizationId, projectId, ingestToken, ...body })
          .returning(),
      );
      return await reply.code(201).send(rows.map(present)[0]);
    } catch (error) {
      if (violates(error, 'sources_project_fk')) throw new HttpError(404, 'Project not found');
      throw error;
    }
  });

  app.get(`${base}/sources/:sourceId`, async (request) => {
    const { organizationId } = await requireMember(context, request, 'sources:read');
    const { sourceId } = sourceParams.parse(request.params);
    return withTenant(db, organizationId, async (tx) => {
      const source = await findSource(tx, sourceId);
      const sourceDestinations = await tx
        .select(destinationColumns)
        .from(destinations)
        .where(eq(destinations.sourceId, sourceId))
        .orderBy(asc(destinations.createdAt));
      const recent = await tx
        .select({ id: events.id, eventType: events.eventType, receivedAt: events.receivedAt })
        .from(events)
        .where(and(eq(events.organizationId, organizationId), eq(events.sourceId, sourceId)))
        .orderBy(desc(events.receivedAt))
        .limit(RECENT_EVENTS);
      const sent = await listDeliveries(
        tx,
        organizationId,
        recent.map((event) => event.id),
      );
      return {
        ...present(source),
        destinations: sourceDestinations,
        recentEvents: recent.map((event) => ({
          ...event,
          deliveries: sent.filter((delivery) => delivery.eventId === event.id),
        })),
      };
    });
  });

  app.patch(`${base}/sources/:sourceId`, async (request) => {
    const { organizationId } = await requireMember(context, request, 'sources:write');
    const { sourceId } = sourceParams.parse(request.params);
    const { enabled, signingSecret } = sourceChanges.parse(request.body);
    return withTenant(db, organizationId, async (tx) => {
      const { provider } = await findSource(tx, sourceId);
      if (signingSecret && provider !== 'generic' && !signingSecret.startsWith('whsec_')) {
        throw new HttpError(
          400,
          'Use the webhook signing secret, which starts with whsec_. Never share your secret key (sk_).',
        );
      }
      const rows = await tx
        .update(sources)
        .set({
          updatedAt: new Date(),
          ...(enabled !== undefined && { enabled }),
          ...(signingSecret && { signingSecret: secretBox.encrypt(signingSecret, organizationId) }),
        })
        .where(eq(sources.id, sourceId))
        .returning();
      return rows.map(present)[0];
    });
  });

  app.post(`${base}/sources/:sourceId/destinations`, async (request, reply) => {
    const { organizationId } = await requireMember(context, request, 'sources:write');
    const { sourceId } = sourceParams.parse(request.params);
    const body = destinationBody.parse(request.body);
    const signingSecret = secretBox.encrypt(generateSigningSecret(), organizationId);
    const [destination] = await withTenant(db, organizationId, async (tx) => {
      await findSource(tx, sourceId);
      return tx
        .insert(destinations)
        .values({ organizationId, sourceId, signingSecret, ...body })
        .returning(destinationColumns);
    });
    return reply.code(201).send(destination);
  });

  /** The customer's app needs this one, to check that requests come from HookFlow. */
  app.get(`${base}/destinations/:destinationId/signing-secret`, async (request, reply) => {
    const { organizationId } = await requireMember(context, request, 'sources:write');
    const { destinationId } = destinationParams.parse(request.params);
    const [destination] = await withTenant(db, organizationId, (tx) =>
      tx
        .select({ signingSecret: destinations.signingSecret })
        .from(destinations)
        .where(eq(destinations.id, destinationId)),
    );
    if (!destination) throw new HttpError(404, 'Destination not found');
    const signingSecret = secretBox.decrypt(destination.signingSecret, organizationId);
    return reply.header('cache-control', 'no-store').send({ signingSecret });
  });

  app.patch(`${base}/destinations/:destinationId`, async (request) => {
    const { organizationId } = await requireMember(context, request, 'sources:write');
    const { destinationId } = destinationParams.parse(request.params);
    const { enabled } = destinationChanges.parse(request.body);
    const [destination] = await withTenant(db, organizationId, (tx) =>
      tx
        .update(destinations)
        .set({ enabled })
        .where(eq(destinations.id, destinationId))
        .returning(destinationColumns),
    );
    if (!destination) throw new HttpError(404, 'Destination not found');
    return destination;
  });
}

/** The deliveries of these events, each with the result of its latest finished attempt. */
function listDeliveries(tx: Tx, organizationId: string, eventIds: string[]) {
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
      and(eq(deliveries.organizationId, organizationId), inArray(deliveries.eventId, eventIds)),
    )
    .orderBy(asc(deliveries.id));
}

async function findSource(tx: Tx, sourceId: string) {
  const [source] = await tx.select().from(sources).where(eq(sources.id, sourceId));
  if (!source) throw new HttpError(404, 'Source not found');
  return source;
}
