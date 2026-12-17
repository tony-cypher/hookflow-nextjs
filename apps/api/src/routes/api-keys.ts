import { and, apiKeyAccess, apiKeys, desc, eq, isNull, withTenant } from '@hookflow/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireMember, type AccessContext } from '../access.ts';
import { generateApiKey } from '../api-key.ts';
import { audit } from '../audit.ts';
import { HttpError, violates } from '../errors.ts';

const projectParams = z.object({ projectId: z.uuid() });
const keyParams = projectParams.extend({ keyId: z.uuid() });
const keyBody = z.object({
  name: z.string().trim().min(1).max(60),
  access: z.enum(apiKeyAccess.enumValues),
});

// The hash is left out on purpose.
const columns = {
  id: apiKeys.id,
  name: apiKeys.name,
  access: apiKeys.access,
  prefix: apiKeys.prefix,
  lastUsedAt: apiKeys.lastUsedAt,
  createdAt: apiKeys.createdAt,
};

export function apiKeyRoutes(app: FastifyInstance, context: AccessContext) {
  const { db } = context;
  const url = '/api/v1/organizations/:organizationId/projects/:projectId/api-keys';

  app.get(url, async (request) => {
    const { organizationId } = await requireMember(context, request, 'api-keys:read');
    const { projectId } = projectParams.parse(request.params);
    return withTenant(db, organizationId, (tx) =>
      tx
        .select(columns)
        .from(apiKeys)
        .where(and(eq(apiKeys.projectId, projectId), isNull(apiKeys.revokedAt)))
        .orderBy(desc(apiKeys.createdAt)),
    );
  });

  app.post(url, async (request, reply) => {
    const actor = await requireMember(context, request, 'api-keys:write');
    const { organizationId, userId } = actor;
    const { projectId } = projectParams.parse(request.params);
    const { name, access } = keyBody.parse(request.body);
    const { key, prefix, keyHash } = generateApiKey();
    try {
      const [saved] = await withTenant(db, organizationId, async (tx) => {
        await audit(tx, actor, 'api_key.created', `${name} (${prefix}…)`);
        return tx
          .insert(apiKeys)
          .values({ organizationId, projectId, name, access, prefix, keyHash, createdBy: userId })
          .returning(columns);
      });
      // The only response that ever contains the full key.
      return await reply
        .code(201)
        .header('cache-control', 'no-store')
        .send({ ...saved, key });
    } catch (error) {
      if (violates(error, 'api_keys_project_fk')) throw new HttpError(404, 'Project not found');
      throw error;
    }
  });

  app.delete(`${url}/:keyId`, async (request, reply) => {
    const actor = await requireMember(context, request, 'api-keys:write');
    const { projectId, keyId } = keyParams.parse(request.params);
    await withTenant(db, actor.organizationId, async (tx) => {
      const [revoked] = await tx
        .update(apiKeys)
        .set({ revokedAt: new Date() })
        .where(
          and(eq(apiKeys.id, keyId), eq(apiKeys.projectId, projectId), isNull(apiKeys.revokedAt)),
        )
        .returning({ name: apiKeys.name, prefix: apiKeys.prefix });
      if (!revoked) throw new HttpError(404, 'API key not found');
      await audit(tx, actor, 'api_key.revoked', `${revoked.name} (${revoked.prefix}…)`);
    });
    return reply.code(204).send();
  });
}
