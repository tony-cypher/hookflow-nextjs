'use client';

import { useRouter } from 'next/navigation';
import { ConfirmButton } from '@/components/confirm-button';
import { buttonClass, ErrorMessage } from '@/components/ui';
import { send } from '@/lib/send';
import { useAction } from '@/lib/use-action';

/** Matches the API, which replays this many at a time. */
const MAX_REPLAYS = 1000;

/** Ignores the source and search filters, so the label says how many will be sent. */
export function ReplayFailedButton({ url, count }: { url: string; count: number }) {
  const deliveries =
    count > MAX_REPLAYS ? `the oldest ${MAX_REPLAYS}` : count === 1 ? '1 delivery' : `all ${count}`;
  return (
    <ConfirmButton
      label={`Send ${deliveries} again`}
      confirmLabel={`Yes, send ${deliveries}`}
      cancelLabel="Cancel"
      tone="secondary"
      action={() => send('POST', url)}
    />
  );
}

export function ReplayButton({
  url,
  destinationId,
  label,
}: {
  url: string;
  destinationId: string;
  label: string;
}) {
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
            await send('POST', url, { destinationId });
            router.refresh();
          })
        }
      >
        {label}
      </button>
    </span>
  );
}
