import Link from 'next/link';
import { List, Title } from '@/components/ui';
import { listOrganizations } from '@/lib/api';
import { CreateOrganizationForm } from './create-organization';

export const metadata = { title: 'Organizations | HookFlow' };

export default async function OrganizationsPage() {
  const organizations = await listOrganizations();
  return (
    <div className="grid gap-8">
      <Title>{organizations.length > 0 ? 'Organizations' : 'Create your first organization'}</Title>
      {organizations.length > 0 && (
        <List>
          {organizations.map(({ id, name, slug }) => (
            <li key={id}>
              <Link
                href={`/orgs/${slug}`}
                className="block py-3 text-sm font-medium hover:underline"
              >
                {name}
              </Link>
            </li>
          ))}
        </List>
      )}
      <CreateOrganizationForm />
    </div>
  );
}
