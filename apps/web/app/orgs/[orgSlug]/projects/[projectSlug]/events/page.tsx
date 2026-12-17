import Link from 'next/link';
import { AutoRefresh } from '@/components/auto-refresh';
import { EventList } from '@/components/event-list';
import { buttonClass, Empty, Field, Title } from '@/components/ui';
import { getOrganization, getProject, listEvents } from '@/lib/api';
import { toQuery } from '@/lib/query';
import { ReplayFailedButton } from './replay';

export const metadata = { title: 'Events | HookFlow' };

const filters = [
  { status: undefined, label: 'All' },
  { status: 'failed', label: 'Failed' },
  { status: 'active', label: 'In progress' },
  { status: 'delivered', label: 'Delivered' },
  { status: 'unsent', label: 'Not sent' },
];

export default async function EventsPage({
  params,
  searchParams,
}: PageProps<'/orgs/[orgSlug]/projects/[projectSlug]/events'>) {
  const { orgSlug, projectSlug } = await params;
  const search = await searchParams;
  const read = (name: string) => {
    const value = search[name];
    return typeof value === 'string' && value !== '' ? value : undefined;
  };
  const [status, q, sourceId, before] = [read('status'), read('q'), read('source'), read('before')];

  const { id: organizationId, canManage } = await getOrganization(orgSlug);
  const project = await getProject(organizationId, projectSlug);
  const { events, nextBefore, failedDeliveries, retentionDays } = await listEvents(
    organizationId,
    project.id,
    { status, q, sourceId, before },
  );
  const projectPath = `/orgs/${orgSlug}/projects/${projectSlug}`;
  const linkTo = (changes: object) =>
    `${projectPath}/events${toQuery({ status, q, source: sourceId, ...changes })}`;
  const isSending = events.some(({ deliveries }) =>
    deliveries.some((delivery) => ['pending', 'delivering'].includes(delivery.status)),
  );
  const paused = failedDeliveries.total - failedDeliveries.replayable;

  return (
    <>
      {isSending && <AutoRefresh />}
      <div className="grid gap-1">
        <Title>Events</Title>
        <Empty>Events are deleted after {retentionDays} days.</Empty>
      </div>

      <div className="grid gap-4">
        <nav aria-label="Filter" className="flex flex-wrap gap-2">
          {filters.map((filter) => (
            <Link
              key={filter.label}
              href={linkTo({ status: filter.status })}
              aria-current={filter.status === status ? 'true' : undefined}
              className={filter.status === status ? buttonClass.primary : buttonClass.secondary}
            >
              {filter.label}
              {filter.status === 'failed' && failedDeliveries.total > 0
                ? ` (${failedDeliveries.total})`
                : ''}
            </Link>
          ))}
        </nav>
        <form className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 grow">
            <Field
              key={q}
              label="Event type or ID"
              name="q"
              type="search"
              defaultValue={q}
              maxLength={255}
            />
          </div>
          {status && <input type="hidden" name="status" value={status} />}
          {sourceId && <input type="hidden" name="source" value={sourceId} />}
          <button className={buttonClass.secondary}>Search</button>
        </form>
        {sourceId && (
          <p className="text-sm">
            Showing one source only.{' '}
            <Link href={linkTo({ source: undefined })} className="underline">
              Show all sources
            </Link>
          </p>
        )}
      </div>

      {status === 'failed' && failedDeliveries.total > 0 && (
        <div className="grid justify-items-start gap-3 text-sm">
          <p>
            These events ran out of retries, so HookFlow has stopped sending them. Fix the problem
            in your app first, then send them again.
            {paused > 0 && ` ${paused} can’t be sent until you resume their destination.`}
          </p>
          {canManage && failedDeliveries.replayable > 0 && (
            <ReplayFailedButton
              count={failedDeliveries.replayable}
              url={`/api/v1/organizations/${organizationId}/projects/${project.id}/replay-failed`}
            />
          )}
        </div>
      )}

      {events.length > 0 ? (
        <EventList events={events} projectPath={projectPath} />
      ) : (
        <Empty>{status || q || before ? 'No matching events.' : 'Nothing received yet.'}</Empty>
      )}
      {(before || nextBefore) && (
        <nav aria-label="Pages" className="flex gap-4 text-sm">
          {before && (
            <Link href={linkTo({})} className="underline">
              Newest
            </Link>
          )}
          {nextBefore && (
            <Link href={linkTo({ before: nextBefore })} className="underline">
              Older
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
