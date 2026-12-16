import { nextPath } from '@/lib/next-path';
import { SignInForm } from './form';

export const metadata = { title: 'Sign in | HookFlow' };

export default async function SignInPage({ searchParams }: PageProps<'/sign-in'>) {
  const { next, reset } = await searchParams;
  return (
    <>
      {reset && (
        <p role="status" className="text-sm text-green-700 dark:text-green-400">
          Your password is changed. Sign in with the new one.
        </p>
      )}
      <SignInForm next={nextPath(next)} />
    </>
  );
}
