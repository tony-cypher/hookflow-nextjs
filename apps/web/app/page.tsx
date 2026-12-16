import { connection } from 'next/server';
import { getSystemStatus } from './system-status';

export default async function Home() {
  await connection(); // Check on every request, not once at build time.
  const services = await getSystemStatus();

  return (
    <main className="mx-auto max-w-xl px-6 py-24">
      <h1 className="text-3xl font-semibold tracking-tight">HookFlow</h1>
      <p className="mt-3 text-neutral-600 dark:text-neutral-400">
        Receive, monitor, retry and replay webhook events.
      </p>
      <h2 className="mt-12 text-sm font-medium">System status</h2>
      <ul className="mt-3 divide-y divide-neutral-200 border-y border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
        {services.map(({ name, ok }) => (
          <li key={name} className="flex justify-between py-3 text-sm">
            <span>{name}</span>
            <span
              className={
                ok ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'
              }
            >
              {ok ? 'Available' : 'Unavailable'}
            </span>
          </li>
        ))}
      </ul>
    </main>
  );
}
