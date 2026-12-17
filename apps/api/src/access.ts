import { and, eq, members, sql, type Db } from '@hookflow/db';
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hashApiKey } from './api-key.ts';
import type { Actor } from './audit.ts';
import type { Auth } from './auth.ts';
import { HttpError } from './errors.ts';
import type { RateLimiter } from './rate-limit.ts';

type Permission =
  | `${'projects' | 'api-keys' | 'sources'}:${'read' | 'write'}`
  | 'events:read'
  | 'events:replay'
  | 'audit-log:read';
type Role = (typeof members.$inferSelect)['role'];

const everything: Permission[] = [
  'projects:read',
  'projects:write',
  'api-keys:read',
  'api-keys:write',
  'sources:read',
  'sources:write',
  'events:read',
  'events:replay',
  'audit-log:read',
];

// Owners differ from admins only in organization settings, which Better Auth enforces.
const permissions: Record<Role, Permission[]> = {
  owner: everything,
  admin: everything,
  member: ['projects:read', 'api-keys:read', 'sources:read', 'events:read'],
};

export interface AccessContext {
  auth: Auth;
  db: Db;
  webUrl: string;
  limiter: RateLimiter;
}

const organizationParams = z.object({ organizationId: z.uuid() });

/** For the dashboard: checks that the signed-in user may do this in the organization in the URL. */
export async function requireMember(
  { auth, db, webUrl, limiter }: AccessContext,
  request: FastifyRequest,
  permission: Permission,
): Promise<Actor> {
  // Stops other websites from acting through a signed-in user's browser.
  if (request.method !== 'GET' && request.headers.origin !== webUrl) {
    throw new HttpError(403, 'Request came from an unknown website');
  }
  const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
  if (!session) throw new HttpError(401, 'Sign in to continue');
  await limiter.check('user', session.user.id);

  const { organizationId } = organizationParams.parse(request.params);
  const userId = session.user.id;
  const [member] = await db
    .select({ role: members.role })
    .from(members)
    .where(and(eq(members.organizationId, organizationId), eq(members.userId, userId)));

  // Outsiders get the same answer whether or not the organization exists.
  if (!member) throw new HttpError(404, 'Organization not found');
  if (!permissions[member.role].includes(permission)) {
    throw new HttpError(403, 'Your role does not allow this');
  }
  return { organizationId, userId, email: session.user.email };
}

type ApiKeyRow = {
  id: string;
  organization_id: string;
  project_id: string;
  access: 'read' | 'write';
};

/** For customers' own code: checks the bearer API key, which belongs to a single project. */
export async function requireApiKey(
  { db, limiter }: Pick<AccessContext, 'db' | 'limiter'>,
  request: FastifyRequest,
  access: 'read' | 'write',
) {
  const key = /^Bearer (hf_[\w-]{43})$/.exec(request.headers.authorization ?? '')?.[1];
  const { rows } = key
    ? await db.execute<ApiKeyRow>(sql`select * from authenticate_api_key(${hashApiKey(key)})`)
    : { rows: [] };
  const [row] = rows;
  if (!row) throw new HttpError(401, 'Missing or invalid API key');
  await limiter.check('apiKey', row.id);
  if (access === 'write' && row.access !== 'write') {
    throw new HttpError(403, 'This API key is read-only');
  }
  return { organizationId: row.organization_id, projectId: row.project_id };
}
