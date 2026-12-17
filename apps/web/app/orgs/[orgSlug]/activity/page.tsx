import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Empty, List, Title } from '@/components/ui';
import { getOrganization, listAuditLog } from '@/lib/api';
import { formatDateTime } from '@/lib/format';

export const metadata = { title: 'Activity | HookFlow' };

const descriptions: Record<string, string> = {
  'organization.created': 'Created the organization',
  'organization.updated': 'Changed the organization',
  'member.invited': 'Invited a member',
  'member.joined': 'Joined the organization',
  'member.removed': 'Removed a member',
  'member.left': 'Left the organization',
  'member.role_changed': 'Changed a member’s role',
  'invitation.canceled': 'Canceled an invitation',
  'project.created': 'Created a project',
  'api_key.created': 'Created an API key',
  'api_key.revoked': 'Revoked an API key',
  'source.created': 'Created a source',
  'source.paused': 'Paused a source',
  'source.resumed': 'Resumed a source',
  'source.secret_changed': 'Changed a source’s signing secret',
  'source.old_secret_removed': 'Stopped a source’s old signing secret',
  'destination.created': 'Added a destination',
  'destination.paused': 'Paused a destination',
  'destination.resumed': 'Resumed a destination',
  'destination.secret_viewed': 'Viewed a destination’s signing secret',
  'destination.secret_replaced': 'Replaced a destination’s signing secret',
  'destination.old_secret_removed': 'Stopped a destination’s old signing secret',
  'event.replayed': 'Sent an event again',
  'failed_events.replayed': 'Sent all failed events again',
};

export default async function ActivityPage({
  params,
  searchParams,
}: PageProps<'/orgs/[orgSlug]/activity'>) {
  const { id, slug, canManage } = await getOrganization((await params).orgSlug);
  if (!canManage) notFound();
  const { before } = await searchParams;
  const { entries, nextBefore } = await listAuditLog(
    id,
    typeof before === 'string' ? before : undefined,
  );
  return (
    <>
      <Title>Activity</Title>
      {entries.length > 0 ? (
        <List>
          {entries.map(({ id: entryId, actorEmail, action, target, createdAt }) => (
            <li
              key={entryId}
              className="grid gap-1 py-3 text-sm text-neutral-600 dark:text-neutral-400"
            >
              <div className="flex flex-wrap justify-between gap-x-4">
                <span className="font-medium text-neutral-900 dark:text-neutral-100">
                  {descriptions[action] ?? action}
                </span>
                <time dateTime={createdAt}>{formatDateTime(createdAt)}</time>
              </div>
              {target && <p className="break-all">{target}</p>}
              <p className="break-all">By {actorEmail}</p>
            </li>
          ))}
        </List>
      ) : (
        <Empty>Nothing here yet.</Empty>
      )}
      {nextBefore && (
        <Link href={`/orgs/${slug}/activity?before=${nextBefore}`} className="text-sm underline">
          Older
        </Link>
      )}
    </>
  );
}
