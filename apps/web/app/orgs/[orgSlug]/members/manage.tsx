'use client';

import { useRouter } from 'next/navigation';
import { ConfirmButton } from '@/components/confirm-button';
import { Field, Form, Select, type Values } from '@/components/ui';
import { authClient, mustSucceed } from '@/lib/auth-client';
import { useAction } from '@/lib/use-action';

const { organization } = authClient;

export function InviteForm({ organizationId }: { organizationId: string }) {
  const router = useRouter();
  const { run, pending, error } = useAction();

  const submit = (values: Values, form: HTMLFormElement) =>
    run(async () => {
      const email = values('email');
      const role = values('role') === 'admin' ? 'admin' : 'member';
      await mustSucceed(organization.inviteMember({ organizationId, email, role }));
      form.reset();
      router.refresh();
    });

  return (
    <Form submitLabel="Send invitation" pending={pending} error={error} onSubmit={submit}>
      <Field label="Email" name="email" type="email" required />
      <Select label="Role" name="role">
        <option value="member">Member: can view</option>
        <option value="admin">Admin: can view and change</option>
      </Select>
    </Form>
  );
}

export function RemoveMemberButton(props: { organizationId: string; memberId: string }) {
  const { organizationId, memberId } = props;
  return (
    <ConfirmButton
      label="Remove"
      confirmLabel="Remove member"
      action={() =>
        mustSucceed(organization.removeMember({ organizationId, memberIdOrEmail: memberId }))
      }
    />
  );
}

export function CancelInvitationButton({ invitationId }: { invitationId: string }) {
  return (
    <ConfirmButton
      label="Cancel"
      confirmLabel="Cancel invitation"
      action={() => mustSucceed(organization.cancelInvitation({ invitationId }))}
    />
  );
}
