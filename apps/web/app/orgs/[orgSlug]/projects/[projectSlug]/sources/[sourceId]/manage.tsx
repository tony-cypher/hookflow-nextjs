'use client';

import { useRouter } from 'next/navigation';
import { buttonClass, ErrorMessage, Field, Form } from '@/components/ui';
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
