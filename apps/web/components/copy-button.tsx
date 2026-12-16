'use client';

import { useState } from 'react';
import { useAction } from '@/lib/use-action';
import { buttonClass, ErrorMessage } from './ui';

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const { run, error } = useAction();

  const copy = () =>
    run(async () => {
      await navigator.clipboard.writeText(value).catch(() => {
        throw new Error('Copying was blocked. Select the text and copy it yourself.');
      });
      setCopied(true);
    });

  return (
    <>
      <button type="button" className={`${buttonClass.primary} shrink-0`} onClick={copy}>
        {copied ? 'Copied' : label}
      </button>
      <ErrorMessage>{error}</ErrorMessage>
    </>
  );
}
