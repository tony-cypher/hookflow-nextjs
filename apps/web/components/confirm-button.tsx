'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAction } from '@/lib/use-action';
import { buttonClass, ErrorMessage } from './ui';

/** An action that needs a second click, because it deletes something or has a wide effect. Refreshes the page when done. */
export function ConfirmButton({
  label,
  confirmLabel,
  cancelLabel = 'Keep',
  tone = 'danger',
  action,
}: {
  label: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'secondary';
  action: () => Promise<unknown>;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const { run, pending, error } = useAction();

  if (!asking) {
    return (
      <button type="button" className={buttonClass[tone]} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <span className="flex items-center gap-2">
      <ErrorMessage>{error}</ErrorMessage>
      <button type="button" className={buttonClass.secondary} onClick={() => setAsking(false)}>
        {cancelLabel}
      </button>
      <button
        type="button"
        className={tone === 'danger' ? buttonClass.danger : buttonClass.primary}
        disabled={pending}
        onClick={() =>
          run(async () => {
            await action();
            setAsking(false);
            router.refresh();
          })
        }
      >
        {confirmLabel}
      </button>
    </span>
  );
}
