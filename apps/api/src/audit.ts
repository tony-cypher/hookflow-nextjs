import { auditLogs, type Db, type Tx } from '@hookflow/db';

export type AuditAction =
  | 'organization.created'
  | 'organization.updated'
  | 'member.invited'
  | 'member.joined'
  | 'member.removed'
  | 'member.left'
  | 'member.role_changed'
  | 'invitation.canceled'
  | 'project.created'
  | 'api_key.created'
  | 'api_key.revoked'
  | 'source.created'
  | 'source.paused'
  | 'source.resumed'
  | 'source.secret_changed'
  | 'source.old_secret_removed'
  | 'destination.created'
  | 'destination.paused'
  | 'destination.resumed'
  | 'destination.secret_viewed'
  | 'destination.secret_replaced'
  | 'destination.old_secret_removed'
  | 'event.replayed'
  | 'failed_events.replayed';

export interface Actor {
  organizationId: string;
  userId: string;
  email: string;
}

/** Records who did something. Use the transaction that makes the change, so neither exists alone. */
export async function audit(tx: Tx | Db, actor: Actor, action: AuditAction, target?: string) {
  await tx.insert(auditLogs).values({
    organizationId: actor.organizationId,
    actorId: actor.userId,
    actorEmail: actor.email,
    action,
    target,
  });
}
