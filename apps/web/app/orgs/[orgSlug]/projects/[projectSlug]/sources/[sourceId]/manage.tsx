'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmButton } from '@/components/confirm-button';
import { CopyButton } from '@/components/copy-button';
import { buttonClass, ErrorMessage, Field, Form } from '@/components/ui';
import { formatDateTime } from '@/lib/format';
import { send } from '@/lib/send';
import { useAction } from '@/lib/use-action';

/** Pauses or resumes a source or a destination. */
export function PauseButton({ url, enabled }: { url: string; enabled: boolean }) {
  const router = useRouter();
  const { run, pending, error } = useAction();
  return (
    <span className="flex shrink-0 items-center gap-3">
      <ErrorMessage>{error}</ErrorMessage>
      <button
        type="button"
        className={buttonClass.secondary}
        disabled={pending}
        onClick={() =>
          run(async () => {
            await send('PATCH', url, { enabled: !enabled });
            router.refresh();
          })
        }
      >
        {enabled ? 'Pause' : 'Resume'}
      </button>
    </span>
  );
}

export function SigningSecretForm({ url, isSet }: { url: string; isSet: boolean }) {
  const router = useRouter();
  const { run, pending, error } = useAction();
  return (
    <Form
      submitLabel={isSet ? 'Replace secret' : 'Save secret'}
      pending={pending}
      error={error}
      onSubmit={(values, form) =>
        run(async () => {
          await send('PATCH', url, { signingSecret: values('signingSecret') });
          form.reset();
          router.refresh();
        })
      }
    >
      <Field
        label={isSet ? 'New signing secret' : 'Signing secret'}
        name="signingSecret"
        type="password"
        autoComplete="off"
        required
        minLength={8}
        maxLength={500}
        placeholder={isSet ? 'A secret is saved' : undefined}
      />
    </Form>
  );
}

/** Fetches a destination's signing secret only when asked, so it isn't part of every page load. */
export function ShowSecretButton({ url }: { url: string }) {
  const [secret, setSecret] = useState<string>();
  const { run, pending, error } = useAction();
  if (secret) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <code className="min-w-0 break-all">{secret}</code>
        <CopyButton value={secret} label="Copy secret" />
      </div>
    );
  }
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        className="underline"
        disabled={pending}
        onClick={() =>
          run(async () => {
            const { signingSecret } = await send<{ signingSecret: string }>('GET', url);
            setSecret(signingSecret);
          })
        }
      >
        Show signing secret
      </button>
      <ErrorMessage>{error}</ErrorMessage>
    </div>
  );
}

/** Gives a destination a new signing secret. The old one keeps working for a day. */
export function ReplaceSecretButton({ url }: { url: string }) {
  return (
    <ConfirmButton
      label="Replace secret"
      confirmLabel="Replace secret"
      cancelLabel="Cancel"
      tone="secondary"
      action={() => send('POST', url)}
    />
  );
}

/** Shown while a replaced secret still works. */
export function OldSecretNotice({ url, until }: { url: string; until: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <p>The old secret also works until {formatDateTime(until)}.</p>
      <ConfirmButton
        label="Stop it now"
        confirmLabel="Stop old secret"
        action={() => send('DELETE', url)}
      />
    </div>
  );
}

export function AddDestinationForm({ url }: { url: string }) {
  const router = useRouter();
  const { run, pending, error } = useAction();
  return (
    <Form
      submitLabel="Add destination"
      pending={pending}
      error={error}
      onSubmit={(values, form) =>
        run(async () => {
          await send('POST', url, { name: values('name'), url: values('url') });
          form.reset();
          router.refresh();
        })
      }
    >
      <Field label="Destination name" name="name" required maxLength={60} />
      <Field
        label="URL"
        name="url"
        type="url"
        required
        maxLength={2000}
        placeholder="https://example.com/webhooks"
      />
    </Form>
  );
}
