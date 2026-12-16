import { notFound } from 'next/navigation';
import { Empty, List, Title } from '@/components/ui';
import { getOrganization, listApiKeys, listProjects, type ApiKey } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { CreateKeyForm, RevokeKeyButton } from './api-keys';

export const metadata = { title: 'API keys | HookFlow' };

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
  const project = (await listProjects(organizationId)).find(({ slug }) => slug === projectSlug);
  if (!project) notFound();
  const keys = await listApiKeys(organizationId, project.id);
  const keysUrl = `/api/v1/organizations/${organizationId}/projects/${project.id}/api-keys`;

  return (
    <>
      <Title>{project.name}</Title>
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
