import { asc, eq, projects, withTenant } from '@hookflow/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireApiKey, requireMember, type AccessContext } from '../access.ts';
import { audit } from '../audit.ts';
import { HttpError, violates } from '../errors.ts';
import { slugify } from '@hookflow/config/slug';

const projectBody = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .refine((name) => slugify(name) !== '', 'Use at least one letter or number (a-z, 0-9)'),
});

const columns = {
  id: projects.id,
  name: projects.name,
  slug: projects.slug,
  createdAt: projects.createdAt,
};

export function projectRoutes(app: FastifyInstance, context: AccessContext) {
  const { db } = context;
  const url = '/api/v1/organizations/:organizationId/projects';

  app.get(url, async (request) => {
    const { organizationId } = await requireMember(context, request, 'projects:read');
    return withTenant(db, organizationId, (tx) =>
      tx.select(columns).from(projects).orderBy(asc(projects.name)),
    );
  });

  app.post(url, async (request, reply) => {
    const actor = await requireMember(context, request, 'projects:write');
    const { organizationId } = actor;
    const { name } = projectBody.parse(request.body);
    try {
      const [project] = await withTenant(db, organizationId, async (tx) => {
        await audit(tx, actor, 'project.created', name);
        return tx
          .insert(projects)
          .values({ organizationId, name, slug: slugify(name) })
          .returning(columns);
      });
      return await reply.code(201).send(project);
    } catch (error) {
      if (violates(error, 'projects_org_slug_key')) {
        throw new HttpError(409, 'A project with this name already exists');
      }
      throw error;
    }
  });

  /** The project an API key belongs to. Lets customers check that their key works. */
  app.get('/api/v1/project', async (request) => {
    const { organizationId, projectId } = await requireApiKey(context, request, 'read');
    const [project] = await withTenant(db, organizationId, (tx) =>
      tx.select(columns).from(projects).where(eq(projects.id, projectId)),
    );
    return project;
  });
}
