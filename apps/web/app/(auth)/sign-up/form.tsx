'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Empty, Field, Form, Title, type Values } from '@/components/ui';
import { authClient, mustSucceed } from '@/lib/auth-client';
import { useAction } from '@/lib/use-action';

export function SignUpForm({ next }: { next: string }) {
  const [sentTo, setSentTo] = useState<string>();
  const { run, pending, error } = useAction();

  if (sentTo) {
    return (
      <>
        <Title>Check your email</Title>
        <Empty>
          We sent a link to {sentTo}. Open it to confirm your address and finish signing up.
        </Empty>
      </>
    );
  }

  const submit = (values: Values) =>
    run(async () => {
      const email = values('email');
      await mustSucceed(
        authClient.signUp.email({
          name: values('name'),
          email,
          password: values('password'),
          callbackURL: next,
        }),
      );
      setSentTo(email);
    });

  return (
    <>
      <Title>Create account</Title>
      <Form submitLabel="Create account" pending={pending} error={error} onSubmit={submit}>
        <Field label="Name" name="name" autoComplete="name" required maxLength={80} />
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field
          label="Password (10 characters or more)"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          maxLength={128}
        />
      </Form>
      <p className="text-sm">
        Already have an account?{' '}
        <Link className="underline" href={`/sign-in?next=${encodeURIComponent(next)}`}>
          Sign in
        </Link>
      </p>
    </>
  );
}
