'use client';

import { useRouter } from 'next/navigation';
import { Field, Form, type Values } from '@/components/ui';
import { send } from '@/lib/send';
import { useAction } from '@/lib/use-action';

export function CreateProjectForm(props: { organizationId: string; organizationSlug: string }) {
  const router = useRouter();
  const { run, pending, error } = useAction();

  const submit = (values: Values) =>
    run(async () => {
      const url = `/api/v1/organizations/${props.organizationId}/projects`;
      const { slug } = await send<{ slug: string }>('POST', url, { name: values('name') });
      router.push(`/orgs/${props.organizationSlug}/projects/${slug}`);
    });

  return (
    <Form submitLabel="Create project" pending={pending} error={error} onSubmit={submit}>
      <Field label="Project name" name="name" required maxLength={60} />
    </Form>
  );
}
