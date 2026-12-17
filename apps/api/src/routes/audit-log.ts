import { auditLogs, and, desc, eq, lt, withTenant } from '@hookflow/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireMember, type AccessContext } from '../access.ts';

const PAGE_SIZE = 50;
const query = z.strictObject({ before: z.uuid().optional() });

export function auditLogRoutes(app: FastifyInstance, context: AccessContext) {
  app.get('/api/v1/organizations/:organizationId/audit-log', async (request) => {
    const { organizationId } = await requireMember(context, request, 'audit-log:read');
    const { before } = query.parse(request.query);
    const rows = await withTenant(context.db, organizationId, (tx) =>
      tx
        .select({
          id: auditLogs.id,
          actorEmail: auditLogs.actorEmail,
          action: auditLogs.action,
          target: auditLogs.target,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.organizationId, organizationId),
            before ? lt(auditLogs.id, before) : undefined,
          ),
        )
        .orderBy(desc(auditLogs.id))
        .limit(PAGE_SIZE + 1),
    );
    const entries = rows.slice(0, PAGE_SIZE);
    return { entries, nextBefore: rows.length > PAGE_SIZE ? entries.at(-1)?.id : null };
  });
}
