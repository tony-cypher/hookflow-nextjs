import Link from 'next/link';
import { CopyButton } from '@/components/copy-button';
import { Empty, List, Title } from '@/components/ui';
import { getOrganization, getSource, type SourceDetails } from '@/lib/api';
import { deliveryStatus } from '@/lib/delivery-status';
import { formatDateTime } from '@/lib/format';
import { sourceStatus } from '@/lib/source-status';
import { AddDestinationForm, PauseButton, ShowSecretButton, SigningSecretForm } from './manage';

export const metadata = { title: 'Source | HookFlow' };

const secretHelp: Record<SourceDetails['provider'], string> = {
  paystack:
    'In the Paystack dashboard, save the address above as your webhook URL. Then go to Developers, API configuration, Webhook signing secret, and paste the secret here.',
  stripe: 'In Stripe, add an endpoint with the address above. Then paste its signing secret here.',
  generic: 'Use the same secret here and in the service that sends the webhooks.',
};

export default async function SourcePage({
  params,
}: PageProps<'/orgs/[orgSlug]/projects/[projectSlug]/sources/[sourceId]'>) {
  const { orgSlug, projectSlug, sourceId } = await params;
  const { id: organizationId, canManage } = await getOrganization(orgSlug);
  const source = await getSource(organizationId, sourceId);
  const organizationUrl = `/api/v1/organizations/${organizationId}`;
  const sourceUrl = `${organizationUrl}/sources/${source.id}`;

  return (
    <>
      <div className="grid gap-1">
        <Link href={`/orgs/${orgSlug}/projects/${projectSlug}`} className="text-sm underline">
          Back to project
        </Link>
        <div className="flex items-center justify-between gap-4">
          <Title>{source.name}</Title>
          {canManage && <PauseButton url={sourceUrl} enabled={source.enabled} />}
        </div>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">{sourceStatus(source)}</p>
      </div>

      <section className="grid gap-3">
        <h2 className="font-medium">Webhook address</h2>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <code className="min-w-0 break-all">{source.url}</code>
          <CopyButton value={source.url} label="Copy address" />
        </div>
      </section>

      {canManage && (
        <section className="grid gap-3">
          <h2 className="font-medium">Signing secret</h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            {secretHelp[source.provider]} Webhooks without a valid signature are rejected.
          </p>
          <SigningSecretForm url={sourceUrl} isSet={source.hasSigningSecret} />
        </section>
      )}

      <section className="grid gap-4">
        <h2 className="font-medium">Destinations</h2>
        {source.destinations.length > 0 ? (
          <List>
            {source.destinations.map(({ id, name, url, enabled }) => (
              <li key={id} className="grid gap-2 py-3 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {name}
                      {!enabled && ' (paused, new events are not sent here)'}
                    </span>
                    <span className="block truncate text-neutral-600 dark:text-neutral-400">
                      {url}
                    </span>
                  </span>
                  {canManage && (
                    <PauseButton url={`${organizationUrl}/destinations/${id}`} enabled={enabled} />
                  )}
                </div>
                {canManage && (
                  <ShowSecretButton url={`${organizationUrl}/destinations/${id}/signing-secret`} />
                )}
              </li>
            ))}
          </List>
        ) : (
          <Empty>
            No destinations yet. Events are saved, but only events that arrive after you add a
            destination are sent to it.
          </Empty>
        )}
        {canManage && <AddDestinationForm url={`${sourceUrl}/destinations`} />}
      </section>

      <section className="grid gap-4">
        <h2 className="font-medium">Latest events</h2>
        {source.recentEvents.length > 0 ? (
          <List>
            {source.recentEvents.map(({ id, eventType, receivedAt, deliveries }) => (
              <li key={id} className="grid gap-1 py-3 text-sm">
                <div className="flex flex-wrap justify-between gap-x-4">
                  <span className="min-w-0 truncate font-medium">
                    {eventType ?? 'Unknown type'}
                  </span>
                  <time dateTime={receivedAt} className="text-neutral-600 dark:text-neutral-400">
                    {formatDateTime(receivedAt)}
                  </time>
                </div>
                {deliveries.map((delivery) => (
                  <p key={delivery.id} className="text-neutral-600 dark:text-neutral-400">
                    {delivery.destination}: {deliveryStatus(delivery)}
                  </p>
                ))}
                {deliveries.length === 0 && (
                  <p className="text-neutral-600 dark:text-neutral-400">
                    Not sent, because no destination was active.
                  </p>
                )}
              </li>
            ))}
          </List>
        ) : (
          <Empty>Nothing received yet.</Empty>
        )}
      </section>
    </>
  );
}
