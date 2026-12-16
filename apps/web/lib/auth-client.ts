import { organizationClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient({ plugins: [organizationClient()] });

/** Waits for a Better Auth call. If it failed, throws a message that can be shown to the user. */
export async function mustSucceed(
  call: Promise<{ error: { message?: string | undefined } | null }>,
): Promise<void> {
  const { error } = await call;
  if (error) throw new Error(error.message ?? 'Something went wrong. Try again.');
}
