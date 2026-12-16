import Link from 'next/link';
import { Empty, List, Title } from '@/components/ui';
import { getOrganization, getProject, listApiKeys, listSources, type ApiKey } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { sourceStatus } from '@/lib/source-status';
import { CreateKeyForm, RevokeKeyButton } from './api-keys';
import { CreateSourceForm } from './create-source';

export const metadata = { title: 'Project | HookFlow' };

const describe = ({ access, lastUsedAt }: ApiKey) =>
  [
    access === 'write' ? 'Read and write' : 'Read only',
    lastUsedAt ? `Last used ${formatDate(lastUsedAt)}` : 'Never used',
  ].join(' · ');

export default async function ProjectPage({
  params,
}: PageProps<'/orgs/[orgSlug]/projects/[projectSlug]'>) {
  const { orgSlug, projectSlug } = await params;
  const { id: organizationId, canManage } = await getOrganization(orgSlug);
  const project = await getProject(organizationId, projectSlug);
  const [sources, keys] = await Promise.all([
    listSources(organizationId, project.id),
    listApiKeys(organizationId, project.id),
  ]);
  const projectUrl = `/api/v1/organizations/${organizationId}/projects/${project.id}`;
  const keysUrl = `${projectUrl}/api-keys`;

  return (
    <>
      <Title>{project.name}</Title>
      <section className="grid gap-4">
        <h2 className="font-medium">Sources</h2>
        {sources.length > 0 ? (
          <List>
            {sources.map((source) => (
              <li key={source.id}>
                <Link
                  href={`/orgs/${orgSlug}/projects/${projectSlug}/sources/${source.id}`}
                  className="flex items-center justify-between gap-4 py-3 text-sm hover:underline"
                >
                  <span className="min-w-0 truncate font-medium">{source.name}</span>
                  <span className="text-neutral-600 dark:text-neutral-400">
                    {sourceStatus(source)}
                  </span>
                </Link>
              </li>
            ))}
          </List>
        ) : (
          <Empty>No sources yet. A source gives you an address to receive webhooks at.</Empty>
        )}
        {canManage && (
          <CreateSourceForm
            url={`${projectUrl}/sources`}
            projectPath={`/orgs/${orgSlug}/projects/${projectSlug}`}
          />
        )}
      </section>
      <section className="grid gap-4">
        <h2 className="font-medium">API keys</h2>
        {keys.length > 0 ? (
          <List>
            {keys.map((key) => (
              <li key={key.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{key.name}</span>
                  <span className="text-neutral-600 dark:text-neutral-400">
                    <code>{key.prefix}…</code> · {describe(key)}
                  </span>
                </span>
                {canManage && <RevokeKeyButton url={`${keysUrl}/${key.id}`} />}
              </li>
            ))}
          </List>
        ) : (
          <Empty>No API keys yet. Your code uses one to call the HookFlow API.</Empty>
        )}
        {canManage && <CreateKeyForm url={keysUrl} />}
      </section>
    </>
  );
}
