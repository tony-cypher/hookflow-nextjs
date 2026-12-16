import { NavLink } from '@/components/nav-link';
import { getOrganization, getProject } from '@/lib/api';

export default async function ProjectLayout({
  children,
  params,
}: LayoutProps<'/orgs/[orgSlug]/projects/[projectSlug]'>) {
  const { orgSlug, projectSlug } = await params;
  const { id } = await getOrganization(orgSlug);
  const { name } = await getProject(id, projectSlug);
  const path = `/orgs/${orgSlug}/projects/${projectSlug}`;
  return (
    <>
      <nav aria-label="Project" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span className="font-medium">{name}</span>
        <NavLink href={path} exact>
          Overview
        </NavLink>
        <NavLink href={`${path}/events`}>Events</NavLink>
      </nav>
      {children}
    </>
  );
}
