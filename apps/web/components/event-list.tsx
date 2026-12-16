import Link from 'next/link';
import type { EventSummary } from '@/lib/api';
import { deliveryStatus } from '@/lib/delivery-status';
import { formatDateTime } from '@/lib/format';
import { List } from './ui';

export function EventList({
  events,
  projectPath,
}: {
  events: EventSummary[];
  projectPath: string;
}) {
  return (
    <List>
      {events.map(({ id, eventType, receivedAt, source, deliveries }) => (
        <li key={id} className="grid gap-1 py-3 text-sm text-neutral-600 dark:text-neutral-400">
          <div className="flex flex-wrap justify-between gap-x-4">
            <Link
              href={`${projectPath}/events/${id}`}
              className="min-w-0 truncate font-medium text-neutral-900 hover:underline dark:text-neutral-100"
            >
              {eventType ?? 'Unknown type'}
            </Link>
            <time dateTime={receivedAt}>{formatDateTime(receivedAt)}</time>
          </div>
          <p>From {source.name}</p>
          {deliveries.map((delivery) => (
            <p
              key={delivery.id}
              className={delivery.status === 'dead' ? 'text-red-700 dark:text-red-400' : undefined}
            >
              {delivery.destination}: {deliveryStatus(delivery)}
            </p>
          ))}
          {deliveries.length === 0 && <p>Not sent, because no destination was active.</p>}
        </li>
      ))}
    </List>
  );
}
