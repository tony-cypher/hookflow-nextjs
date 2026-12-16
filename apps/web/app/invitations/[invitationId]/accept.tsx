'use client';

import { useRouter } from 'next/navigation';
import { Form } from '@/components/ui';
import { authClient, mustSucceed } from '@/lib/auth-client';
import { useAction } from '@/lib/use-action';

export function AcceptInvitation(props: { invitationId: string; email: string }) {
  const { invitationId, email } = props;
  const router = useRouter();
  const { run, pending, error } = useAction();

  const accept = () =>
    run(async () => {
      await mustSucceed(authClient.organization.acceptInvitation({ invitationId }));
      router.push('/orgs');
    });

  return (
    <Form submitLabel="Accept invitation" pending={pending} error={error} onSubmit={accept}>
      <p className="text-sm">You are signed in as {email}.</p>
    </Form>
  );
}
