'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAction } from '@/lib/use-action';
import { buttonClass, ErrorMessage } from './ui';

/** A destructive action that needs a second click. Refreshes the page when done. */
export function ConfirmButton({
  label,
  confirmLabel,
  action,
}: {
  label: string;
  confirmLabel: string;
  action: () => Promise<unknown>;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const { run, pending, error } = useAction();

  if (!asking) {
    return (
      <button type="button" className={buttonClass.danger} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <span className="flex items-center gap-2">
      <ErrorMessage>{error}</ErrorMessage>
      <button type="button" className={buttonClass.secondary} onClick={() => setAsking(false)}>
        Keep
      </button>
      <button
        type="button"
        className={buttonClass.danger}
        disabled={pending}
        onClick={() =>
          run(async () => {
            await action();
            router.refresh();
          })
        }
      >
        {confirmLabel}
      </button>
    </span>
  );
}
