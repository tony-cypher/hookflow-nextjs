import Link from 'next/link';
import { Title } from '@/components/ui';
import { ResetPasswordForm } from './form';

export const metadata = { title: 'Choose a new password | HookFlow' };

export default async function ResetPasswordPage({ searchParams }: PageProps<'/reset-password'>) {
  const { token } = await searchParams;
  return (
    <>
      <Title>Choose a new password</Title>
      {typeof token === 'string' ? (
        <ResetPasswordForm token={token} />
      ) : (
        <p className="text-sm">
          This link has expired or was already used.{' '}
          <Link className="underline" href="/forgot-password">
            Get a new one
          </Link>
        </p>
      )}
    </>
  );
}
