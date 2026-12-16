import type { ComponentProps, ReactNode, SubmitEvent } from 'react';

const button =
  'inline-flex h-9 items-center justify-center rounded-md px-3.5 text-sm font-medium outline-offset-2 focus-visible:outline-2 disabled:opacity-50';

export const buttonClass = {
  primary: `${button} bg-neutral-900 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200`,
  secondary: `${button} border border-neutral-300 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-900`,
  danger: `${button} text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950`,
};

const control =
  'h-9 rounded-md border border-neutral-300 bg-transparent px-3 text-sm dark:border-neutral-700 dark:bg-neutral-950';

export function Field({ label, ...input }: ComponentProps<'input'> & { label: string }) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      <input className={`${control} w-full font-normal`} {...input} />
    </label>
  );
}

export function Select({ label, ...select }: ComponentProps<'select'> & { label: string }) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      <select className={`${control} font-normal`} {...select} />
    </label>
  );
}

/** Reads a text field or select by its name. */
export type Values = (name: string) => string;

/** A form with its error message and submit button. */
export function Form({
  submitLabel,
  pending,
  error,
  onSubmit,
  children,
}: {
  submitLabel: string;
  pending: boolean;
  error: string | undefined;
  onSubmit: (values: Values, form: HTMLFormElement) => void;
  children: ReactNode;
}) {
  return (
    <form
      className="grid max-w-sm gap-4"
      onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const values: Values = (name) => {
          const value = data.get(name);
          return typeof value === 'string' ? value : '';
        };
        onSubmit(values, event.currentTarget);
      }}
    >
      {children}
      <ErrorMessage>{error}</ErrorMessage>
      <button className={`${buttonClass.primary} justify-self-start`} disabled={pending}>
        {submitLabel}
      </button>
    </form>
  );
}

export function ErrorMessage({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-sm text-red-700 dark:text-red-400">
      {children}
    </p>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return <h1 className="text-2xl font-semibold tracking-tight">{children}</h1>;
}

export function List({ children }: { children: ReactNode }) {
  return (
    <ul className="divide-y divide-neutral-200 border-y border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
      {children}
    </ul>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-neutral-600 dark:text-neutral-400">{children}</p>;
}
