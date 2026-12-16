import Link from 'next/link';
import { buttonClass } from '@/components/ui';

export default function Home() {
  return (
    <main className="mx-auto max-w-xl px-6 py-24">
      <h1 className="text-3xl font-semibold tracking-tight">HookFlow</h1>
      <p className="mt-3 text-neutral-600 dark:text-neutral-400">
        Receive, monitor, retry and replay webhook events.
      </p>
      <div className="mt-8 flex gap-3">
        <Link href="/sign-up" className={buttonClass.primary}>
          Create account
        </Link>
        <Link href="/sign-in" className={buttonClass.secondary}>
          Sign in
        </Link>
      </div>
    </main>
  );
}
