'use client';

import { useRouter } from 'next/navigation';
import { Field, Form, type Values } from '@/components/ui';
import { authClient, mustSucceed } from '@/lib/auth-client';
import { useAction } from '@/lib/use-action';

export function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter();
  const { run, pending, error } = useAction();

  const submit = (values: Values) =>
    run(async () => {
      const newPassword = values('password');
      await mustSucceed(authClient.resetPassword({ token, newPassword }));
      router.push('/sign-in?reset=1');
    });

  return (
    <Form submitLabel="Save password" pending={pending} error={error} onSubmit={submit}>
      <Field
        label="New password (10 characters or more)"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={10}
        maxLength={128}
      />
    </Form>
  );
}
