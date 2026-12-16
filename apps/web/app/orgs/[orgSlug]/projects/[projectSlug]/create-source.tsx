'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Field, Form, Select } from '@/components/ui';
import { send } from '@/lib/send';
import { useAction } from '@/lib/use-action';

export function CreateSourceForm({ url, projectPath }: { url: string; projectPath: string }) {
  const router = useRouter();
  const [provider, setProvider] = useState('paystack');
  const { run, pending, error } = useAction();

  return (
    <Form
      submitLabel="Create source"
      pending={pending}
      error={error}
      onSubmit={(values) =>
        run(async () => {
          const { id } = await send<{ id: string }>('POST', url, {
            provider,
            name: values('name'),
            ...(provider === 'generic' && {
              signatureHeader: values('signatureHeader'),
              eventIdHeader: values('eventIdHeader').trim() || undefined,
            }),
          });
          router.push(`${projectPath}/sources/${id}`);
        })
      }
    >
      <Select
        label="Webhooks come from"
        value={provider}
        onChange={(event) => setProvider(event.target.value)}
      >
        <option value="paystack">Paystack</option>
        <option value="stripe">Stripe</option>
        <option value="generic">Another service</option>
      </Select>
      <Field label="Source name" name="name" required maxLength={60} placeholder="Live payments" />
      {provider === 'generic' && (
        <>
          <Field
            label="Signature header (HMAC-SHA256)"
            name="signatureHeader"
            required
            placeholder="X-Hub-Signature-256"
          />
          <Field
            label="Event ID header (optional)"
            name="eventIdHeader"
            placeholder="X-GitHub-Delivery"
          />
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            The ID is how HookFlow spots duplicates. Without it, two webhooks with the same content
            count as one.
          </p>
        </>
      )}
    </Form>
  );
}
