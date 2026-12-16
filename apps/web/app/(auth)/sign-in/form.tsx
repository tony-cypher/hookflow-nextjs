'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Field, Form, Title, type Values } from '@/components/ui';
import { authClient } from '@/lib/auth-client';
import { useAction } from '@/lib/use-action';

export function SignInForm({ next }: { next: string }) {
  const router = useRouter();
  const { run, pending, error } = useAction();

  const submit = (values: Values) =>
    run(async () => {
      const { error: problem } = await authClient.signIn.email({
        email: values('email'),
        password: values('password'),
        callbackURL: next,
      });
      if (problem?.code === 'EMAIL_NOT_VERIFIED') {
        throw new Error('Confirm your email address first. We sent you a new link.');
      }
      if (problem) throw new Error(problem.message ?? 'Something went wrong. Try again.');
      router.push(next);
    });

  return (
    <>
      <Title>Sign in</Title>
      <Form submitLabel="Sign in" pending={pending} error={error} onSubmit={submit}>
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </Form>
      <p className="flex justify-between text-sm">
        <Link className="underline" href={`/sign-up?next=${encodeURIComponent(next)}`}>
          Create account
        </Link>
        <Link className="underline" href="/forgot-password">
          Forgot password?
        </Link>
      </p>
    </>
  );
}
