import Link from 'next/link';
import { Empty, List, Title } from '@/components/ui';
import { getOrganization, listProjects } from '@/lib/api';
import { CreateProjectForm } from './create-project';

export const metadata = { title: 'Projects | HookFlow' };

export default async function ProjectsPage({ params }: PageProps<'/orgs/[orgSlug]'>) {
  const organization = await getOrganization((await params).orgSlug);
  const projects = await listProjects(organization.id);
  return (
    <>
      <Title>Projects</Title>
      {projects.length > 0 ? (
        <List>
          {projects.map(({ id, name, slug }) => (
            <li key={id}>
              <Link
                href={`/orgs/${organization.slug}/projects/${slug}`}
                className="block py-3 text-sm font-medium hover:underline"
              >
                {name}
              </Link>
            </li>
          ))}
        </List>
      ) : (
        <Empty>No projects yet. Use one project per app or environment.</Empty>
      )}
      {organization.canManage && (
        <CreateProjectForm organizationId={organization.id} organizationSlug={organization.slug} />
      )}
    </>
  );
}
