import { eq, users, withTenant, type Db } from '@hookflow/db';
import { createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { z } from 'zod';
import { audit, type AuditAction } from './audit.ts';

const membership = z.object({ organizationId: z.uuid(), userId: z.uuid(), role: z.string() });
const invitation = z.object({ organizationId: z.uuid(), email: z.string(), role: z.string() });

/** Organization changes go through Better Auth, so they are recorded after its endpoints ran. */
export const auditOrganizationChanges = (db: Db) =>
  createAuthMiddleware(async (ctx) => {
    if (!ctx.path?.startsWith('/organization/')) return;
    const change = await describe(db, ctx.path, ctx.context.returned);
    if (!change) return; // Failed, or changed nothing.
    const session = await getSessionFromCtx(ctx);
    if (!session) return;
    const { organizationId, action, target } = change;
    const actor = { organizationId, userId: session.user.id, email: session.user.email };
    await withTenant(db, organizationId, (tx) => audit(tx, actor, action, target));
  });

interface Change {
  organizationId: string;
  action: AuditAction;
  target: string;
}

async function describe(db: Db, path: string, result: unknown): Promise<Change | undefined> {
  const emailOf = async (userId: string) => {
    const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
    return user?.email ?? userId;
  };
  switch (path) {
    case '/organization/create':
    case '/organization/update': {
      const { data } = z.object({ id: z.uuid(), name: z.string() }).safeParse(result);
      const action = path.endsWith('create') ? 'organization.created' : 'organization.updated';
      return data && { organizationId: data.id, action, target: data.name };
    }
    case '/organization/invite-member':
    case '/organization/cancel-invitation': {
      const { data } = invitation.safeParse(result);
      const action = path.endsWith('member') ? 'member.invited' : 'invitation.canceled';
      const target = `${data?.email} (${data?.role})`;
      return data && { organizationId: data.organizationId, action, target };
    }
    case '/organization/accept-invitation': {
      const { data } = z.object({ invitation }).safeParse(result);
      if (!data) return;
      const { organizationId, email, role } = data.invitation;
      return { organizationId, action: 'member.joined', target: `${email} (${role})` };
    }
    case '/organization/remove-member': {
      const { data } = z.object({ member: membership }).safeParse(result);
      if (!data) return;
      const { organizationId, userId } = data.member;
      return { organizationId, action: 'member.removed', target: await emailOf(userId) };
    }
    case '/organization/leave': {
      const { data } = membership.safeParse(result);
      if (!data) return;
      const { organizationId, userId } = data;
      return { organizationId, action: 'member.left', target: await emailOf(userId) };
    }
    case '/organization/update-member-role': {
      const { data } = membership.safeParse(result);
      if (!data) return;
      const target = `${await emailOf(data.userId)} (${data.role})`;
      return { organizationId: data.organizationId, action: 'member.role_changed', target };
    }
  }
}
