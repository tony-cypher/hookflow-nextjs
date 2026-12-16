'use client';

import { slugify } from '@hookflow/config/slug';
import { useRouter } from 'next/navigation';
import { Field, Form, type Values } from '@/components/ui';
import { authClient } from '@/lib/auth-client';
import { useAction } from '@/lib/use-action';

async function createOrganization(name: string): Promise<string> {
  const base = slugify(name) || 'org';
  const create = (slug: string) => authClient.organization.create({ name, slug });
  let result = await create(base);
  // Names can repeat across customers but addresses cannot, so add a random ending.
  if (result.error?.code === 'ORGANIZATION_ALREADY_EXISTS') {
    result = await create(`${base}-${crypto.randomUUID().slice(0, 6)}`);
  }
  if (result.error) throw new Error(result.error.message ?? 'Something went wrong. Try again.');
  return result.data.slug;
}

export function CreateOrganizationForm() {
  const router = useRouter();
  const { run, pending, error } = useAction();

  const submit = (values: Values) =>
    run(async () => {
      const slug = await createOrganization(values('name').trim());
      router.push(`/orgs/${slug}`);
    });

  return (
    <Form submitLabel="Create organization" pending={pending} error={error} onSubmit={submit}>
      <Field label="Organization name" name="name" required maxLength={60} pattern=".*\S.*" />
    </Form>
  );
}
