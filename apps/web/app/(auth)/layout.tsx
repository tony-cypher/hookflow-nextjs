import Link from 'next/link';
import type { ReactNode } from 'react';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto grid max-w-sm gap-6 px-6 py-20">
      <Link href="/" className="text-sm font-semibold">
        HookFlow
      </Link>
      {children}
    </main>
  );
}
