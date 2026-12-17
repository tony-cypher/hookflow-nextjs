import {
  and,
  deliveries,
  destinations,
  eq,
  events,
  outbox,
  sql,
  withTenant,
  type Db,
  type sources,
} from '@hookflow/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../errors.ts';
import { describeEvent } from '../event.ts';
import type { RateLimiter } from '../rate-limit.ts';
import type { SecretBox } from '@hookflow/config/secret-box';
import { verifyGeneric, verifyPaystack, verifyStripe } from '../signature.ts';

const MAX_BODY_BYTES = 1024 * 1024;

type SourceRow = {
  id: string;
  organization_id: string;
  provider: (typeof sources.$inferSelect)['provider'];
  enabled: boolean;
  /** Encrypted. The current one, and the previous one while it still works. */
  signing_secrets: string[];
  signature_header: string | null;
  event_id_header: string | null;
};

const params = z.object({ token: z.string() });

/** The public endpoint that payment providers and other services send webhooks to. */
export function ingestRoutes(app: FastifyInstance, { db, secretBox, limiter }: IngestContext) {
  app.register((scope, _options, done) => {
    // Signatures cover the exact bytes, so nothing may parse the body first.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, next) =>
      next(null, body),
    );

    scope.post('/in/:token', { bodyLimit: MAX_BODY_BYTES }, async (request, reply) => {
      const { token } = params.parse(request.params);
      const { rows } = await db.execute<SourceRow>(sql`select * from find_source(${token})`);
      const [source] = rows;
      if (!source) throw new HttpError(404, 'Unknown webhook address');
      if (!source.enabled) throw new HttpError(503, 'This source is paused');

      const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      if (!isAuthentic(source, secretBox, { headers: request.headers, body })) {
        request.log.warn({ sourceId: source.id }, 'Rejected a webhook with a bad signature');
        throw new HttpError(401, 'Missing or invalid signature');
      }

      // Counted after the signature check, so forged requests cannot use up a customer's limit.
      await limiter.check('ingest', source.id);
      await limiter.check('ingestBytes', source.organization_id, body.length);

      const event = describeEvent(source.provider, source.event_id_header, request.headers, body);
      const id = await saveEvent(db, source, {
        ...event,
        body: secretBox.encryptBytes(body, source.organization_id),
      });
      // Duplicates get a success answer too, otherwise the provider would keep sending them.
      return reply.code(200).send(id ? { id } : { duplicate: true });
    });
    done();
  });
}

export interface IngestContext {
  db: Db;
  secretBox: SecretBox;
  limiter: RateLimiter;
}

type Signed = Pick<Parameters<typeof verifyStripe>[0], 'headers' | 'body'>;

function isAuthentic(source: SourceRow, secretBox: SecretBox, request: Signed): boolean {
  return source.signing_secrets.some((encrypted) => {
    const secret = secretBox.decrypt(encrypted, source.organization_id);
    return isSignedWith(source, { ...request, secret });
  });
}

function isSignedWith(source: SourceRow, signed: Parameters<typeof verifyStripe>[0]): boolean {
  switch (source.provider) {
    case 'stripe':
      return verifyStripe(signed);
    case 'paystack':
      return verifyPaystack(signed);
    case 'generic':
      return source.signature_header !== null && verifyGeneric(signed, source.signature_header);
  }
}

type NewEvent = ReturnType<typeof describeEvent> & { body: Buffer };

/**
 * Saves the event with its deliveries and outbox rows in one transaction. Once this returns, a
 * crash or Redis outage can delay the event but not lose it. Returns null for a duplicate.
 */
function saveEvent(db: Db, source: SourceRow, event: NewEvent): Promise<string | null> {
  const organizationId = source.organization_id;
  const sourceId = source.id;
  return withTenant(db, organizationId, async (tx) => {
    const [saved] = await tx
      .insert(events)
      .values({ organizationId, sourceId, ...event })
      .onConflictDoNothing({ target: [events.sourceId, events.idempotencyKey] })
      .returning({ id: events.id });
    if (!saved) return null;

    const targets = await tx
      .select({ destinationId: destinations.id })
      .from(destinations)
      .where(and(eq(destinations.sourceId, sourceId), eq(destinations.enabled, true)));
    if (targets.length > 0) {
      const created = await tx
        .insert(deliveries)
        .values(targets.map((target) => ({ organizationId, eventId: saved.id, ...target })))
        .returning({ deliveryId: deliveries.id, destinationId: deliveries.destinationId });
      await tx.insert(outbox).values(created.map((row) => ({ organizationId, ...row })));
    }
    return saved.id;
  });
}
