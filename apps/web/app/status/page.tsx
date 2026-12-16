import { connection } from 'next/server';
import { getSystemStatus } from './system-status';

export const metadata = { title: 'System status | HookFlow' };

export default async function StatusPage() {
  await connection(); // Check on every request, not once at build time.
  const services = await getSystemStatus();

  return (
    <main className="mx-auto max-w-xl px-6 py-24">
      <h1 className="text-2xl font-semibold tracking-tight">System status</h1>
      <ul className="mt-6 divide-y divide-neutral-200 border-y border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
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
