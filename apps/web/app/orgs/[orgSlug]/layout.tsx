import Link from 'next/link';
import { getOrganization } from '@/lib/api';

export default async function OrganizationLayout({
  children,
  params,
}: LayoutProps<'/orgs/[orgSlug]'>) {
  const { name, slug } = await getOrganization((await params).orgSlug);
  return (
    <div className="grid gap-8">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <p className="text-lg font-semibold">{name}</p>
        <nav className="flex gap-4 text-sm">
          <Link className="hover:underline" href={`/orgs/${slug}`}>
            Projects
          </Link>
          <Link className="hover:underline" href={`/orgs/${slug}/members`}>
            Members
          </Link>
        </nav>
      </div>
      {children}
    </div>
  );
}
