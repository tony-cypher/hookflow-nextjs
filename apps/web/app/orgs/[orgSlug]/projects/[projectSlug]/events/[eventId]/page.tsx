import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AutoRefresh } from '@/components/auto-refresh';
import { Empty, Title } from '@/components/ui';
import {
  getEvent,
  getOrganization,
  getProject,
  type Attempt,
  type DeliveryDetails,
  type EventDetails,
} from '@/lib/api';
import { deliveryStatus } from '@/lib/delivery-status';
import { formatDateTime } from '@/lib/format';
import { formatJson } from '@/lib/format-json';
import { ReplayButton } from '../replay';

export const metadata = { title: 'Event | HookFlow' };

const muted = 'text-neutral-600 dark:text-neutral-400';
const codeBlock =
  'max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-md border border-neutral-200 p-3 text-xs dark:border-neutral-800';

export default async function EventPage({
  params,
}: PageProps<'/orgs/[orgSlug]/projects/[projectSlug]/events/[eventId]'>) {
  const { orgSlug, projectSlug, eventId } = await params;
  const { id: organizationId, canManage } = await getOrganization(orgSlug);
  const project = await getProject(organizationId, projectSlug);
  const event = await getEvent(organizationId, eventId);
  if (event.source.projectId !== project.id) notFound();

  const isSending = event.destinations.some(
    ({ enabled, deliveries: [newest] }) =>
      enabled && (newest?.status === 'pending' || newest?.status === 'delivering'),
  );
  return (
    <>
      {isSending && <AutoRefresh />}
      <div className="grid gap-1 text-sm">
        <Title>{event.eventType ?? 'Unknown type'}</Title>
        <p className={muted}>
          Received {formatDateTime(event.receivedAt)} from{' '}
          <Link
            href={`/orgs/${orgSlug}/projects/${projectSlug}/sources/${event.source.id}`}
            className="underline"
          >
            {event.source.name}
          </Link>
        </p>
        <p className={`${muted} break-all`}>Event ID: {event.id}</p>
      </div>

      <section className="grid gap-6">
        <h2 className="font-medium">Deliveries</h2>
        {event.destinations.map((destination) => (
          <DestinationDeliveries
            key={destination.id}
            destination={destination}
            replayUrl={
              canManage
                ? `/api/v1/organizations/${organizationId}/events/${event.id}/replay`
                : undefined
            }
          />
        ))}
        {event.destinations.length === 0 && (
          <Empty>
            This source has no destinations. Add one, then you can send the event to it.
          </Empty>
        )}
      </section>

      <section className="grid gap-3">
        <h2 className="font-medium">Body</h2>
        <Body event={event} />
      </section>

      <section className="grid gap-3">
        <h2 className="font-medium">Headers</h2>
        <dl className="grid gap-2 text-sm">
          {Object.entries(event.headers).map(([name, value]) => (
            <div key={name}>
              <dt className={muted}>{name}</dt>
              <dd className="break-all">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}

function DestinationDeliveries({
  destination,
  replayUrl,
}: {
  destination: EventDetails['destinations'][number];
  /** Left out for people who may not replay. */
  replayUrl: string | undefined;
}) {
  const { id, name, url, enabled, deliveries } = destination;
  const [newest] = deliveries;
  const isUnderWay = newest?.status === 'pending' || newest?.status === 'delivering';
  const label = !newest ? 'Send' : newest.status === 'retrying' ? 'Retry now' : 'Send again';
  return (
    <article className="grid gap-3 border-t border-neutral-200 pt-4 text-sm dark:border-neutral-800">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="truncate font-medium">
            {name}
            {!enabled && ' (paused)'}
          </h3>
          <p className={`${muted} truncate`}>{url}</p>
        </div>
        {replayUrl && enabled && !isUnderWay && (
          <ReplayButton url={replayUrl} destinationId={id} label={label} />
        )}
      </div>
      {deliveries.map((delivery) => (
        <DeliveryHistory key={delivery.id} delivery={delivery} />
      ))}
      {!newest && <p className={muted}>Not sent here.</p>}
    </article>
  );
}

function DeliveryHistory({ delivery }: { delivery: DeliveryDetails }) {
  const { status, trigger, createdAt, attemptCount, attempts } = delivery;
  const latest = attempts.find((attempt) => attempt.attemptNumber === attemptCount);
  const state = { statusCode: null, error: null, ...latest, ...delivery };
  return (
    <div className="grid gap-2">
      <p className={status === 'dead' ? 'text-red-700 dark:text-red-400' : undefined}>
        {trigger === 'replay' && `Sent manually on ${formatDateTime(createdAt)}. `}
        {deliveryStatus(state)}
      </p>
      <ul className={`grid gap-2 ${muted}`}>
        {attempts.map((attempt) => (
          <li key={attempt.attemptNumber}>
            <AttemptDetails attempt={attempt} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function AttemptDetails({ attempt }: { attempt: Attempt }) {
  const { attemptNumber, statusCode, error, responseBody, durationMs, startedAt } = attempt;
  const result = statusCode === null ? error : `HTTP ${statusCode} in ${durationMs} ms`;
  const summary = `Attempt ${attemptNumber}, ${formatDateTime(startedAt)}: ${result}`;
  if (!responseBody) return <p>{summary}</p>;
  return (
    <details>
      <summary className="cursor-pointer">{summary}</summary>
      <pre className={`mt-2 ${codeBlock}`}>{responseBody}</pre>
    </details>
  );
}

function Body({ event: { body, bodyBytes } }: { event: EventDetails }) {
  if (bodyBytes === 0) return <Empty>The body is empty.</Empty>;
  if (body === null) return <Empty>The body is {bodyBytes} bytes of data that isn’t text.</Empty>;
  const isCut = new TextEncoder().encode(body).length < bodyBytes;
  return (
    <>
      {isCut && <Empty>Showing the start only. The full body is {bodyBytes} bytes.</Empty>}
      <pre className={codeBlock}>{formatJson(body)}</pre>
    </>
  );
}
