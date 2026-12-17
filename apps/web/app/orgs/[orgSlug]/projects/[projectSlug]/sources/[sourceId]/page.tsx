import Link from 'next/link';
import { CopyButton } from '@/components/copy-button';
import { EventList } from '@/components/event-list';
import { Empty, List, Title } from '@/components/ui';
import { getOrganization, getSource, listEvents, type SourceDetails } from '@/lib/api';
import { sourceStatus } from '@/lib/source-status';
import {
  AddDestinationForm,
  OldSecretNotice,
  PauseButton,
  ReplaceSecretButton,
  ShowSecretButton,
  SigningSecretForm,
} from './manage';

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
  const { events } = await listEvents(organizationId, source.projectId, {
    sourceId: source.id,
    limit: '10',
  });
  const projectPath = `/orgs/${orgSlug}/projects/${projectSlug}`;
  const organizationUrl = `/api/v1/organizations/${organizationId}`;
  const sourceUrl = `${organizationUrl}/sources/${source.id}`;

  return (
    <>
      <div className="grid gap-1">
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
            {source.hasSigningSecret &&
              ' After you replace the secret, the old one works for another 24 hours.'}
          </p>
          {source.oldSecretWorksUntil && (
            <OldSecretNotice url={`${sourceUrl}/old-secret`} until={source.oldSecretWorksUntil} />
          )}
          <SigningSecretForm url={sourceUrl} isSet={source.hasSigningSecret} />
        </section>
      )}

      <section className="grid gap-4">
        <h2 className="font-medium">Destinations</h2>
        {canManage && source.destinations.length > 0 && (
          <Empty>
            Your application checks deliveries with the signing secret. After you replace it, the
            old one works for another 24 hours.
          </Empty>
        )}
        {source.destinations.length > 0 ? (
          <List>
            {source.destinations.map(({ id, name, url, enabled, oldSecretWorksUntil }) => (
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
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <ShowSecretButton
                      key={oldSecretWorksUntil}
                      url={`${organizationUrl}/destinations/${id}/signing-secret`}
                    />
                    {!oldSecretWorksUntil && (
                      <ReplaceSecretButton
                        url={`${organizationUrl}/destinations/${id}/replace-secret`}
                      />
                    )}
                  </div>
                )}
                {canManage && oldSecretWorksUntil && (
                  <OldSecretNotice
                    url={`${organizationUrl}/destinations/${id}/old-secret`}
                    until={oldSecretWorksUntil}
                  />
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
        {events.length > 0 ? (
          <>
            <EventList events={events} projectPath={projectPath} />
            <Link
              href={`${projectPath}/events?source=${source.id}`}
              className="justify-self-start text-sm underline"
            >
              All events from this source
            </Link>
          </>
        ) : (
          <Empty>Nothing received yet.</Empty>
        )}
      </section>
    </>
  );
}
