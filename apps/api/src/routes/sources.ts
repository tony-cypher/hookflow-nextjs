import { randomBytes } from 'node:crypto';
import { generateSigningSecret, type SecretBox } from '@hookflow/config/secret-box';
import {
  asc,
  destinations,
  eq,
  sources,
  sql,
  withTenant,
  type PgUpdateSetSource,
  type Tx,
} from '@hookflow/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireMember, type AccessContext } from '../access.ts';
import { audit, type Actor, type AuditAction } from '../audit.ts';
import { HttpError, violates } from '../errors.ts';

export interface SourceContext extends AccessContext {
  secretBox: SecretBox;
  ingestUrl: string;
}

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

/** How long the old secret keeps working after it is replaced. */
const ROTATION_PERIOD = sql`now() + interval '24 hours'`;
const noPreviousSecret = { previousSigningSecret: null, previousSecretExpiresAt: null };

/** Null when there is no old secret, or it has stopped working. */
function oldSecretWorksUntil(table: typeof sources | typeof destinations) {
  const expiresAt = table.previousSecretExpiresAt;
  return sql<Date | null>`case when ${expiresAt} > now() then ${expiresAt} end`.mapWith(expiresAt);
}

const destinationColumns = {
  id: destinations.id,
  name: destinations.name,
  url: destinations.url,
  enabled: destinations.enabled,
  oldSecretWorksUntil: oldSecretWorksUntil(destinations),
};

export function sourceRoutes(app: FastifyInstance, context: SourceContext) {
  const { db, secretBox, ingestUrl } = context;
  const base = '/api/v1/organizations/:organizationId';

  /** What the dashboard may see. The signing secret itself never leaves the API. */
  const sourceColumns = {
    id: sources.id,
    projectId: sources.projectId,
    name: sources.name,
    provider: sources.provider,
    enabled: sources.enabled,
    url: sql<string>`${`${ingestUrl}/in/`}::text || ${sources.ingestToken}`,
    hasSigningSecret: sql<boolean>`${sources.signingSecret} is not null`,
    oldSecretWorksUntil: oldSecretWorksUntil(sources),
    signatureHeader: sources.signatureHeader,
    eventIdHeader: sources.eventIdHeader,
  };

  async function findSource(tx: Tx, sourceId: string) {
    const [source] = await tx.select(sourceColumns).from(sources).where(eq(sources.id, sourceId));
    if (!source) throw new HttpError(404, 'Source not found');
    return source;
  }

  app.get(`${base}/projects/:projectId/sources`, async (request) => {
    const { organizationId } = await requireMember(context, request, 'sources:read');
    const { projectId } = projectParams.parse(request.params);
    return withTenant(db, organizationId, (tx) =>
      tx
        .select(sourceColumns)
        .from(sources)
        .where(eq(sources.projectId, projectId))
        .orderBy(asc(sources.createdAt)),
    );
  });

  app.post(`${base}/projects/:projectId/sources`, async (request, reply) => {
    const actor = await requireMember(context, request, 'sources:write');
    const { organizationId } = actor;
    const { projectId } = projectParams.parse(request.params);
    const body = sourceBody.parse(request.body);
    const ingestToken = randomBytes(24).toString('base64url');
    try {
      const [source] = await withTenant(db, organizationId, async (tx) => {
        await audit(tx, actor, 'source.created', body.name);
        return tx
          .insert(sources)
          .values({ organizationId, projectId, ingestToken, ...body })
          .returning(sourceColumns);
      });
      return await reply.code(201).send(source);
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
      return { ...source, destinations: sourceDestinations };
    });
  });

  app.patch(`${base}/sources/:sourceId`, async (request) => {
    const actor = await requireMember(context, request, 'sources:write');
    const { organizationId } = actor;
    const { sourceId } = sourceParams.parse(request.params);
    const { enabled, signingSecret } = sourceChanges.parse(request.body);
    return withTenant(db, organizationId, async (tx) => {
      const { provider, name, hasSigningSecret } = await findSource(tx, sourceId);
      if (signingSecret && provider !== 'generic' && !signingSecret.startsWith('whsec_')) {
        throw new HttpError(
          400,
          'Use the webhook signing secret, which starts with whsec_. Never share your secret key (sk_).',
        );
      }
      if (enabled !== undefined) {
        await audit(tx, actor, enabled ? 'source.resumed' : 'source.paused', name);
      }
      if (signingSecret) await audit(tx, actor, 'source.secret_changed', name);
      const [source] = await tx
        .update(sources)
        .set({
          updatedAt: new Date(),
          ...(enabled !== undefined && { enabled }),
          ...(signingSecret && { signingSecret: secretBox.encrypt(signingSecret, organizationId) }),
          ...(signingSecret &&
            hasSigningSecret && {
              // Correcting a mistyped secret must not end the one the provider still uses.
              previousSigningSecret: sql`case when ${sources.previousSecretExpiresAt} > now()
                then ${sources.previousSigningSecret} else ${sources.signingSecret} end`,
              previousSecretExpiresAt: ROTATION_PERIOD,
            }),
        })
        .where(eq(sources.id, sourceId))
        .returning(sourceColumns);
      return source;
    });
  });

  /** For when the old secret has leaked and must stop working right away. */
  app.delete(`${base}/sources/:sourceId/old-secret`, async (request, reply) => {
    const actor = await requireMember(context, request, 'sources:write');
    const { sourceId } = sourceParams.parse(request.params);
    await withTenant(db, actor.organizationId, async (tx) => {
      const { name } = await findSource(tx, sourceId);
      await tx.update(sources).set(noPreviousSecret).where(eq(sources.id, sourceId));
      await audit(tx, actor, 'source.old_secret_removed', name);
    });
    return reply.code(204).send();
  });

  app.post(`${base}/sources/:sourceId/destinations`, async (request, reply) => {
    const actor = await requireMember(context, request, 'sources:write');
    const { organizationId } = actor;
    const { sourceId } = sourceParams.parse(request.params);
    const body = destinationBody.parse(request.body);
    const signingSecret = secretBox.encrypt(generateSigningSecret(), organizationId);
    const [destination] = await withTenant(db, organizationId, async (tx) => {
      await findSource(tx, sourceId);
      await audit(tx, actor, 'destination.created', body.name);
      return tx
        .insert(destinations)
        .values({ organizationId, sourceId, signingSecret, ...body })
        .returning(destinationColumns);
    });
    return reply.code(201).send(destination);
  });

  /** Changes a destination and records it. */
  async function updateDestination(
    actor: Actor,
    request: FastifyRequest,
    action: AuditAction,
    changes: PgUpdateSetSource<typeof destinations>,
    check?: (current: { oldSecretWorksUntil: Date | null }) => void,
  ) {
    const { destinationId } = destinationParams.parse(request.params);
    return withTenant(db, actor.organizationId, async (tx) => {
      const isThisOne = eq(destinations.id, destinationId);
      const [current] = await tx
        .select(destinationColumns)
        .from(destinations)
        .where(isThisOne)
        .for('update');
      if (!current) throw new HttpError(404, 'Destination not found');
      check?.(current);
      await audit(tx, actor, action, current.name);
      const [destination] = await tx
        .update(destinations)
        .set({ updatedAt: new Date(), ...changes })
        .where(isThisOne)
        .returning(destinationColumns);
      return destination;
    });
  }

  app.patch(`${base}/destinations/:destinationId`, async (request) => {
    const actor = await requireMember(context, request, 'sources:write');
    const { enabled } = destinationChanges.parse(request.body);
    const action = enabled ? 'destination.resumed' : 'destination.paused';
    return updateDestination(actor, request, action, { enabled });
  });

  /** The customer's app needs this one, to check that requests come from HookFlow. */
  app.get(`${base}/destinations/:destinationId/signing-secret`, async (request, reply) => {
    const actor = await requireMember(context, request, 'sources:write');
    const { organizationId } = actor;
    const { destinationId } = destinationParams.parse(request.params);
    const encrypted = await withTenant(db, organizationId, async (tx) => {
      const [destination] = await tx
        .select({ name: destinations.name, signingSecret: destinations.signingSecret })
        .from(destinations)
        .where(eq(destinations.id, destinationId));
      if (!destination) throw new HttpError(404, 'Destination not found');
      await audit(tx, actor, 'destination.secret_viewed', destination.name);
      return destination.signingSecret;
    });
    const signingSecret = secretBox.decrypt(encrypted, organizationId);
    return reply.header('cache-control', 'no-store').send({ signingSecret });
  });

  /** Until the old secret expires, deliveries carry two signatures, one for each. */
  app.post(`${base}/destinations/:destinationId/replace-secret`, async (request) => {
    const actor = await requireMember(context, request, 'sources:write');
    const changes = {
      signingSecret: secretBox.encrypt(generateSigningSecret(), actor.organizationId),
      previousSigningSecret: sql`${destinations.signingSecret}`,
      previousSecretExpiresAt: ROTATION_PERIOD,
    };
    const action = 'destination.secret_replaced';
    return updateDestination(actor, request, action, changes, ({ oldSecretWorksUntil }) => {
      // Replacing twice would end the secret that the customer's app may still use.
      if (oldSecretWorksUntil) {
        throw new HttpError(409, 'The old secret still works. Stop it first.');
      }
    });
  });

  app.delete(`${base}/destinations/:destinationId/old-secret`, async (request, reply) => {
    const actor = await requireMember(context, request, 'sources:write');
    await updateDestination(actor, request, 'destination.old_secret_removed', noPreviousSecret);
    return reply.code(204).send();
  });
}
