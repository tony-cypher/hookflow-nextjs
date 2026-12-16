import Link from 'next/link';
import type { ReactNode } from 'react';
import { requireSession } from '@/lib/api';
import { SignOutButton } from './sign-out';

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { user } = await requireSession();
  return (
    <>
      <header className="border-b border-neutral-200 dark:border-neutral-800">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-6 py-3 text-sm">
          <Link href="/orgs" className="font-semibold">
            HookFlow
          </Link>
          <span className="flex min-w-0 items-center gap-3">
            <span className="truncate text-neutral-600 dark:text-neutral-400">{user.email}</span>
            <SignOutButton />
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-6 py-10">{children}</main>
    </>
  );
}
