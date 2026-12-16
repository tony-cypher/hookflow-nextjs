'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmButton } from '@/components/confirm-button';
import { buttonClass, ErrorMessage, Field, Form, Select, type Values } from '@/components/ui';
import { send } from '@/lib/send';
import { useAction } from '@/lib/use-action';

export function CreateKeyForm({ url }: { url: string }) {
  const router = useRouter();
  const [newKey, setNewKey] = useState<string>();
  const { run, pending, error } = useAction();

  if (newKey) return <NewKey value={newKey} onDone={() => setNewKey(undefined)} />;

  const submit = (values: Values) =>
    run(async () => {
      const body = { name: values('name'), access: values('access') };
      const { key } = await send<{ key: string }>('POST', url, body);
      setNewKey(key);
      router.refresh();
    });

  return (
    <Form submitLabel="Create API key" pending={pending} error={error} onSubmit={submit}>
      <Field label="Key name" name="name" required maxLength={60} placeholder="Production server" />
      <Select label="Access" name="access">
        <option value="read">Read only</option>
        <option value="write">Read and write</option>
      </Select>
    </Form>
  );
}

function NewKey({ value, onDone }: { value: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const { run, error } = useAction();

  const copy = () =>
    run(async () => {
      await navigator.clipboard.writeText(value).catch(() => {
        throw new Error('Copying was blocked. Select the key and copy it yourself.');
      });
      setCopied(true);
    });

  return (
    <div className="grid gap-3 rounded-md border border-neutral-300 p-4 text-sm dark:border-neutral-700">
      <p className="font-medium">Copy this key now. You won’t be able to see it again.</p>
      <code className="break-all">{value}</code>
      <ErrorMessage>{error}</ErrorMessage>
      <div className="flex gap-3">
        <button type="button" className={buttonClass.primary} onClick={copy}>
          {copied ? 'Copied' : 'Copy key'}
        </button>
        <button type="button" className={buttonClass.secondary} onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}

export function RevokeKeyButton({ url }: { url: string }) {
  return (
    <ConfirmButton label="Revoke" confirmLabel="Revoke key" action={() => send('DELETE', url)} />
  );
}
