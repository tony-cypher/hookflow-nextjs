import { organizationClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient({ plugins: [organizationClient()] });

interface AuthProblem {
  message?: string | undefined;
  status?: number;
}

export function explain({ message, status }: AuthProblem): string {
  if (status === 429) return 'Too many attempts. Wait a while, then try again.';
  return message ?? 'Something went wrong. Try again.';
}

/** Waits for a Better Auth call. If it failed, throws a message that can be shown to the user. */
export async function mustSucceed(call: Promise<{ error: AuthProblem | null }>): Promise<void> {
  const { error } = await call;
  if (error) throw new Error(explain(error));
}
