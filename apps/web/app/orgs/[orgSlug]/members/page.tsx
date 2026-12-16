import { List, Title } from '@/components/ui';
import { getOrganization, listInvitations, requireSession, type Role } from '@/lib/api';
import { CancelInvitationButton, InviteForm, RemoveMemberButton } from './manage';

export const metadata = { title: 'Members | HookFlow' };

const roleNames: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };
const row = 'flex items-center justify-between gap-4 py-3 text-sm';

export default async function MembersPage({ params }: PageProps<'/orgs/[orgSlug]/members'>) {
  const { id, members, canManage } = await getOrganization((await params).orgSlug);
  const { user: self } = await requireSession();
  const invitations = canManage ? await listInvitations(id) : [];

  return (
    <>
      <Title>Members</Title>
      <List>
        {members.map(({ id: memberId, user, role }) => (
          <li key={memberId} className={row}>
            <span className="min-w-0">
              <span className="block truncate font-medium">{user.name}</span>
              <span className="block truncate text-neutral-600 dark:text-neutral-400">
                {user.email} · {roleNames[role]}
              </span>
            </span>
            {canManage && role !== 'owner' && user.id !== self.id && (
              <RemoveMemberButton organizationId={id} memberId={memberId} />
            )}
          </li>
        ))}
      </List>
      {invitations.length > 0 && (
        <section className="grid gap-4">
          <h2 className="font-medium">Pending invitations</h2>
          <List>
            {invitations.map(({ id: invitationId, email, role }) => (
              <li key={invitationId} className={row}>
                <span className="min-w-0 truncate">
                  {email} · {roleNames[role]}
                </span>
                <CancelInvitationButton invitationId={invitationId} />
              </li>
            ))}
          </List>
        </section>
      )}
      {canManage && (
        <section className="grid gap-4">
          <h2 className="font-medium">Invite someone</h2>
          <InviteForm organizationId={id} />
        </section>
      )}
    </>
  );
}
