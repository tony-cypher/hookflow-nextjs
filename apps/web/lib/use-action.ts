'use client';

import { useState } from 'react';

/** Runs an async action and tracks whether it is running and what went wrong. */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  const run = (action: () => Promise<void>) => {
    setPending(true);
    setError(undefined);
    action()
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : 'Something went wrong. Try again.'),
      )
      .finally(() => setPending(false));
  };

  return { run, pending, error };
}
