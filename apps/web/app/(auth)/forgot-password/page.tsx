'use client';

import { useState } from 'react';
import { Empty, Field, Form, Title, type Values } from '@/components/ui';
import { authClient, mustSucceed } from '@/lib/auth-client';
import { useAction } from '@/lib/use-action';

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const { run, pending, error } = useAction();

  const submit = (values: Values) =>
    run(async () => {
      const email = values('email');
      await mustSucceed(authClient.requestPasswordReset({ email, redirectTo: '/reset-password' }));
      setSent(true);
    });

  return (
    <>
      <Title>Reset your password</Title>
      {sent ? (
        <Empty>If that address has an account, we sent it a link to choose a new password.</Empty>
      ) : (
        <Form submitLabel="Send reset link" pending={pending} error={error} onSubmit={submit}>
          <Field label="Email" name="email" type="email" autoComplete="email" required />
        </Form>
      )}
    </>
  );
}
